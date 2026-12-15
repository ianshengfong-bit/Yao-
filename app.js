/* =========================================================
YAO V5.1
Firebase 雲端版
消防工程行政管理
app.js

本版本重點：

1. Firebase Email / Password 登入
2. Firestore 雲端資料
3. 案場管理
4. 工作管理
5. 行事曆
6. 工作完成 / 恢復
7. 工作分享
8. 提醒中心
9. 提前 N 天提醒
10. 提前 1 小時提醒
11. 到時間中央 Popup 提醒
12. 「我知道了」後才記錄為已確認
13. 多個提醒自動排隊
14. 每 30 秒自動檢查
15. 回到網頁 / 網頁取得焦點時重新檢查
16. Popup 不依賴原本 HTML
17. Popup DOM 不完整時自動修復
18. 不修改 Firebase Authentication 帳號資料
19. 不修改原本 Firestore 使用者資料結構
20. testReminderPopup() 測試功能
========================================================= */


/* =========================================================
Firebase SDK
========================================================= */

import {
    initializeApp
} from "https://www.gstatic.com/firebasejs/10.12.5/firebase-app.js";

import {capturePlan} from './capture-plan.js';
import {fieldList,projectSummaryCard,rowCard,showUndo,splitChecklist,rowChecklist,frequentThings,noteEditing} from './field-views.js';

import {createAdministration} from "./admin.js?v=20261215-2";
import {createAdminStore} from "./admin-store.js";
import {reminderMoments, telegramSchedule, validReminderTime} from "./reminder-core.js";

import {
    getAuth,
    onAuthStateChanged,
    signInWithEmailAndPassword,
    signOut,
    setPersistence,
    browserLocalPersistence
} from "https://www.gstatic.com/firebasejs/10.12.5/firebase-auth.js";

import {
    initializeFirestore,
    persistentLocalCache,
    persistentMultipleTabManager,
    collection,
    doc,
    setDoc,
    writeBatch,
    addDoc,
    runTransaction,
    updateDoc,
    deleteDoc,
    onSnapshot
} from "https://www.gstatic.com/firebasejs/10.12.5/firebase-firestore.js";


/* =========================================================
Firebase 設定
========================================================= */

const firebaseConfig = {
    apiKey: "AIzaSyDIHHzGpIkuMUvyq5yBrDrb_kvJTAM2QJo",
    authDomain: "yao-fire.firebaseapp.com",
    projectId: "yao-fire",
    storageBucket: "yao-fire.firebasestorage.app",
    messagingSenderId: "981464789073",
    appId: "1:981464789073:web:9188a540a3253cd4fd4870"
};


const firebaseApp =
    initializeApp(firebaseConfig);

const auth =
    getAuth(firebaseApp);

// 資料存一份在手機／電腦本機：開啟更快、訊號差也能先記下，回到有網路自動同步。
let db;
try {
    db = initializeFirestore(firebaseApp, {
        localCache: persistentLocalCache({tabManager: persistentMultipleTabManager()})
    });
} catch (error) {
    console.warn('本機快取無法啟用，改用一般模式', error);
    db = initializeFirestore(firebaseApp, {});
}



// 雲端寫入：先在本機生效（畫面立刻更新），最多等 0.8 秒雲端回應就繼續；
// 訊號差時在背景完成，真的失敗才提示。
function quickWrite(promise,label='資料'){
    let late=false;
    promise.catch(error=>{if(late){console.error(error);toast(label+'沒有同步到雲端，請確認網路後再試一次')}});
    return Promise.race([promise,new Promise(resolve=>setTimeout(()=>{late=true;resolve()},800))]);
}

// 登入過期（雲端拒絕讀取）時，畫面上顯示的只是電腦／手機裡的舊副本。
// 明確提示重新登入，避免在這裡新增的資料沒有同步上雲端。
function syncDenied(error) {
    if (!['permission-denied','unauthenticated'].includes(error?.code)) return;
    if (document.getElementById('yaoAuthExpired')) return;
    const bar = document.createElement('div');
    bar.id = 'yaoAuthExpired';
    bar.className = 'yao-auth-expired';
    bar.setAttribute('role', 'alert');
    bar.innerHTML = '<div><strong>登入已過期，資料沒有在同步</strong><span>目前看到的是這台裝置存的舊資料，新增或修改不會存到雲端。請重新登入。</span></div><button type="button">重新登入</button>';
    bar.querySelector('button').addEventListener('click', async () => {
        try { await signOut(auth); } catch (e) { console.error(e); }
        location.reload();
    });
    document.body.append(bar);
}
/* =========================================================
全域狀態
========================================================= */

let currentUser = null;

let items = [];

let projects = [];
let projectById = new Map();
let renderFrame = null;
let searchRenderTimer = null;
function setProjects(list) {
    projects = list;
    projectById = new Map(list.map(p => [String(p.id), p]));
}

let currentPage = "dashboard";

let editingItemId = null;

let editingProjectId = null;

let unsubscribeProjects = null;

let unsubscribeItems = null;

let unsubscribeInboxNotes = null;

let inboxNotes = [];

let pendingInboxNoteId = null;

let dataReady = false;

let projectsReady = false;

let itemsReady = false;

const administration = createAdministration({
    getUser: () => currentUser,
    getProjects: () => projects,
    getSearch: () => document.querySelector("#searchInput")?.value || "",
    isActive: () => currentPage === "administration",
    getStore: uid => createAdminStore(db, uid),
    toast,
    openProject: () => openProjectModal()
});


/* =========================================================
行事曆
========================================================= */

let calendarDate = new Date();
let selectedCalendarDay = "";

calendarDate.setDate(1);


/* =========================================================
提醒系統
========================================================= */

let reminderCheckTimer = null;

let reminderInitialCheckTimer = null;

let reminderPopupQueue = [];

let reminderPopupShowing = false;

let reminderPopupCurrentRow = null;


/*
 * 提醒已確認紀錄。
 *
 * 只有使用者真正按下
 * 「我知道了」
 * 才會寫入。
 */

const REMINDER_STORAGE_KEY =
    "YAO_REMINDER_ACK_V3";


/* =========================================================
DOM
========================================================= */

const app =
    document.querySelector("#app");

const loginScreen =
    document.querySelector("#loginScreen");

const system =
    document.querySelector("#system");

let loginForm =
    document.querySelector("#loginForm");

let loginEmail =
    document.querySelector("#loginEmail");

let loginPassword =
    document.querySelector("#loginPassword");

let loginError =
    document.querySelector("#loginError");

let loginBtn =
    document.querySelector("#loginBtn");

const logoutBtn =
    document.querySelector("#logoutBtn");


/* =========================================================
今天
========================================================= */

function getTodayISO() {

    const d = new Date();

    const year =
        d.getFullYear();

    const month =
        String(
            d.getMonth() + 1
        ).padStart(2, "0");

    const day =
        String(
            d.getDate()
        ).padStart(2, "0");

    return `${year}-${month}-${day}`;
}


let isoToday =
    getTodayISO();


/* =========================================================
日期工具
========================================================= */

function addDays(number) {

    const d = new Date();

    d.setDate(
        d.getDate() + number
    );

    const year =
        d.getFullYear();

    const month =
        String(
            d.getMonth() + 1
        ).padStart(2, "0");

    const day =
        String(
            d.getDate()
        ).padStart(2, "0");

    return `${year}-${month}-${day}`;
}


function addDaysFromISO(
    isoDate,
    amount
) {

    const parts =
        String(isoDate)
            .split("-")
            .map(Number);

    if (
        parts.length !== 3 ||
        parts.some(Number.isNaN)
    ) {
        return isoDate;
    }

    const date =
        new Date(
            parts[0],
            parts[1] - 1,
            parts[2]
        );

    date.setDate(
        date.getDate() + amount
    );

    return `${date.getFullYear()}-${String(
        date.getMonth() + 1
    ).padStart(2, "0")}-${String(
        date.getDate()
    ).padStart(2, "0")}`;
}


function formatDate(date) {

    if (!date)
        return "";

    return String(date)
        .replaceAll("-", "/");
}


/* =========================================================
HTML 安全
========================================================= */

function esc(text = "") {

    return String(text).replace(
        /[&<>"']/g,
        function (char) {

            return {
                "&": "&amp;",
                "<": "&lt;",
                ">": "&gt;",
                '"': "&quot;",
                "'": "&#39;"
            }[char];

        }
    );
}


/* =========================================================
Toast
========================================================= */

function toast(message) {

    const box =
        document.querySelector("#toast");

    if (!box)
        return;

    box.textContent =
        message;

    box.classList.add("show");

    setTimeout(
        function () {

            box.classList.remove("show");

        },
        1800
    );
}


/* =========================================================
Firestore 路徑
========================================================= */

function userCollection(name) {

    return collection(
        db,
        "users",
        currentUser.uid,
        name
    );
}


/* =========================================================
登入 / 登入介面
========================================================= */

const LOGIN_ACCOUNTS_STORAGE_KEY =
    "YAO_LOGIN_ACCOUNTS_V1";


function getSavedLoginAccounts() {

    try {

        const raw =
            localStorage.getItem(
                LOGIN_ACCOUNTS_STORAGE_KEY
            );

        if (!raw)
            return [];

        const parsed =
            JSON.parse(raw);

        if (!Array.isArray(parsed))
            return [];

        const result = [];
        const seen = new Set();

        parsed.forEach(
            value => {

                const email =
                    String(value || "")
                        .trim();

                if (!email)
                    return;

                const key =
                    email.toLowerCase();

                if (seen.has(key))
                    return;

                seen.add(key);
                result.push(email);

            }
        );

        return result.slice(0, 8);

    }

    catch (error) {

        console.warn(
            "YAO：讀取已記住帳號失敗",
            error
        );

        return [];

    }

}


function saveLoginAccount(email) {

    const value =
        String(email || "")
            .trim();

    if (!value)
        return;

    const current =
        getSavedLoginAccounts();

    const filtered =
        current.filter(
            account =>
                account.toLowerCase() !==
                value.toLowerCase()
        );

    filtered.unshift(value);

    try {

        localStorage.setItem(
            LOGIN_ACCOUNTS_STORAGE_KEY,
            JSON.stringify(
                filtered.slice(0, 8)
            )
        );

    }

    catch (error) {

        console.warn(
            "YAO：記住帳號失敗",
            error
        );

    }

}


function injectLoginStyles() {

    if (
        document.querySelector(
            "#yao-login-style"
        )
    ) {
        return;
    }

    const style =
        document.createElement("style");

    style.id =
        "yao-login-style";

    style.textContent = `

        #loginScreen {
            position: fixed !important;
            inset: 0 !important;
            z-index: 1000 !important;
            display: flex !important;
            align-items: center !important;
            justify-content: center !important;
            padding: 24px !important;
            box-sizing: border-box !important;
            background:
                radial-gradient(
                    circle at 50% 0%,
                    rgba(59,130,246,.08),
                    transparent 38%
                ),
                #f3f4f6 !important;
        }

        #loginScreen.hidden {
            display: none !important;
        }

        #loginScreen .yao-login-shell {
            width: min(440px, 100%);
        }

        #loginScreen .yao-login-brand {
            text-align: center;
            margin-bottom: 22px;
        }

        #loginScreen .yao-login-logo {
            width: 64px;
            height: 64px;
            margin: 0 auto 14px;
            border-radius: 18px;
            display: flex;
            align-items: center;
            justify-content: center;
            background: #ffffff;
            color: #111827;
            font-size: 30px;
            font-weight: 900;
            box-shadow:
                0 14px 35px rgba(15,23,42,.10);
            border: 1px solid #e5e7eb;
        }

        #loginScreen .yao-login-title {
            margin: 0;
            color: #111827;
            font-size: 30px;
            line-height: 1.15;
            font-weight: 850;
            letter-spacing: -.02em;
        }

        #loginScreen .yao-login-subtitle {
            margin-top: 7px;
            color: #6b7280;
            font-size: 14px;
        }

        #loginScreen .yao-login-card {
            background: #ffffff;
            border: 1px solid #e5e7eb;
            border-radius: 22px;
            padding: 28px;
            box-shadow:
                0 24px 70px rgba(15,23,42,.10);
        }

        #loginScreen .yao-login-field {
            margin-bottom: 18px;
        }

        #loginScreen .yao-login-label {
            display: block;
            margin-bottom: 8px;
            color: #374151;
            font-size: 14px;
            font-weight: 750;
        }

        #loginScreen .yao-login-input,
        #loginScreen .yao-login-select {
            width: 100%;
            min-height: 50px;
            box-sizing: border-box;
            padding: 0 14px;
            border: 1px solid #d1d5db;
            border-radius: 13px;
            background: #ffffff;
            color: #111827;
            font-size: 16px;
            outline: none;
            transition:
                border-color .15s ease,
                box-shadow .15s ease;
        }

        #loginScreen .yao-login-input:focus,
        #loginScreen .yao-login-select:focus {
            border-color: #64748b;
            box-shadow:
                0 0 0 4px rgba(100,116,139,.12);
        }

        #loginScreen .yao-login-account-note {
            margin-top: 8px;
            color: #9ca3af;
            font-size: 12px;
            line-height: 1.5;
        }

        #loginScreen .yao-login-remember {
            display: flex;
            align-items: center;
            gap: 9px;
            margin: 2px 0 18px;
            color: #4b5563;
            font-size: 14px;
            cursor: pointer;
            user-select: none;
        }

        #loginScreen .yao-login-remember input {
            width: 17px;
            height: 17px;
            margin: 0;
            accent-color: #111827;
        }

        #loginScreen #loginBtn {
            width: 100%;
            min-height: 52px;
            border: 0;
            border-radius: 13px;
            background: #111827;
            color: #ffffff;
            font-size: 16px;
            font-weight: 800;
            cursor: pointer;
            transition:
                transform .15s ease,
                opacity .15s ease;
        }

        #loginScreen #loginBtn:hover {
            transform: translateY(-1px);
            opacity: .94;
        }

        #loginScreen #loginBtn:disabled {
            cursor: wait;
            opacity: .65;
            transform: none;
        }

        #loginScreen #loginError {
            min-height: 22px;
            margin-top: 12px;
            color: #dc2626;
            font-size: 13px;
            line-height: 1.5;
            text-align: center;
        }

        #loginScreen .yao-login-footer {
            margin-top: 18px;
            text-align: center;
            color: #9ca3af;
            font-size: 12px;
        }

        @media (max-width: 600px) {

            #loginScreen {
                align-items: center !important;
                padding: 18px !important;
                overflow-y: auto;
            }

            #loginScreen .yao-login-shell {
                width: 100%;
            }

            #loginScreen .yao-login-brand {
                margin-bottom: 16px;
            }

            #loginScreen .yao-login-logo {
                width: 56px;
                height: 56px;
                border-radius: 16px;
                font-size: 27px;
            }

            #loginScreen .yao-login-title {
                font-size: 27px;
            }

            #loginScreen .yao-login-card {
                padding: 22px 18px;
                border-radius: 19px;
            }

            #loginScreen .yao-login-input,
            #loginScreen .yao-login-select {
                min-height: 52px;
                font-size: 16px;
            }

            #loginScreen #loginBtn {
                min-height: 54px;
            }
        }

    `;

    document.head.appendChild(style);

}


function buildLoginUI() {

    if (!loginScreen)
        return;

    injectLoginStyles();

    const existingEmail =
        loginEmail
            ? loginEmail.value.trim()
            : "";

    const savedAccounts =
        getSavedLoginAccounts();

    loginScreen.innerHTML = `

        <div class="yao-login-shell">

            <div class="yao-login-brand">

                <div class="yao-login-logo">
                    Y
                </div>

                <h1 class="yao-login-title">
                    Yao
                </h1>

                <div class="yao-login-subtitle">
                    消防工程行政管理
                </div>

            </div>


            <div class="yao-login-card">

                <form
                    id="loginForm"
                    autocomplete="on"
                >

                    <div
                        class="yao-login-field"
                        id="yaoSavedAccountField"
                        style="${savedAccounts.length ? "" : "display:none;"}"
                    >

                        <label
                            class="yao-login-label"
                            for="yaoLoginAccountSelect"
                        >
                            帳號
                        </label>

                        <select
                            id="yaoLoginAccountSelect"
                            class="yao-login-select"
                            autocomplete="username"
                        >

                            ${savedAccounts.map(
                                email => `
                                    <option
                                        value="${esc(email)}"
                                    >
                                        ${esc(email)}
                                    </option>
                                `
                            ).join("")}

                            <option value="__other__">
                                ＋ 使用其他帳號
                            </option>

                        </select>

                        <div class="yao-login-account-note">
                            這台裝置曾經記住的 Yao 帳號
                        </div>

                    </div>


                    <div
                        class="yao-login-field"
                        id="yaoEmailField"
                        style="${savedAccounts.length ? "display:none;" : ""}"
                    >

                        <label
                            class="yao-login-label"
                            for="loginEmail"
                        >
                            Email
                        </label>

                        <input
                            id="loginEmail"
                            class="yao-login-input"
                            type="email"
                            autocomplete="username"
                            placeholder="輸入 Email"
                            value="${esc(
                                existingEmail ||
                                (savedAccounts[0] || "")
                            )}"
                            required
                        >

                    </div>


                    <div class="yao-login-field">

                        <label
                            class="yao-login-label"
                            for="loginPassword"
                        >
                            密碼
                        </label>

                        <input
                            id="loginPassword"
                            class="yao-login-input"
                            type="password"
                            autocomplete="current-password"
                            placeholder="輸入密碼"
                            required
                        >

                    </div>


                    <label class="yao-login-remember">

                        <input
                            id="yaoRememberAccount"
                            type="checkbox"
                            checked
                        >

                        <span>
                            記住這個帳號
                        </span>

                    </label>


                    <button
                        id="loginBtn"
                        type="submit"
                    >
                        登入系統
                    </button>


                    <div
                        id="loginError"
                        role="alert"
                        aria-live="polite"
                    ></div>

                </form>

            </div>


            <div class="yao-login-footer">
                Yao · Firebase
            </div>

        </div>

    `;

    loginForm =
        document.querySelector(
            "#loginForm"
        );

    loginEmail =
        document.querySelector(
            "#loginEmail"
        );

    loginPassword =
        document.querySelector(
            "#loginPassword"
        );

    loginError =
        document.querySelector(
            "#loginError"
        );

    loginBtn =
        document.querySelector(
            "#loginBtn"
        );

    const accountSelect =
        document.querySelector(
            "#yaoLoginAccountSelect"
        );

    const savedAccountField =
        document.querySelector(
            "#yaoSavedAccountField"
        );

    const emailField =
        document.querySelector(
            "#yaoEmailField"
        );

    if (accountSelect) {

        accountSelect.addEventListener(
            "change",
            function () {

                if (
                    accountSelect.value ===
                    "__other__"
                ) {

                    if (savedAccountField) {
                        savedAccountField.style.display =
                            "none";
                    }

                    if (emailField) {
                        emailField.style.display =
                            "";
                    }

                    loginEmail.value = "";
                    loginEmail.focus();

                    return;

                }

                loginEmail.value =
                    accountSelect.value;

                if (savedAccountField) {
                    savedAccountField.style.display =
                        "";
                }

                if (emailField) {
                    emailField.style.display =
                        "none";
                }

            }
        );

        if (savedAccounts.length) {
            loginEmail.value =
                savedAccounts[0];
        }

    }

}


buildLoginUI();


if (loginForm) {

    loginForm.addEventListener(
        "submit",
        async function (event) {

            event.preventDefault();

            if (loginError) {
                loginError.textContent = "";
            }

            const email =
                loginEmail.value.trim();

            const rememberCheckbox =
                document.querySelector(
                    "#yaoRememberAccount"
                );

            const shouldRemember =
                !rememberCheckbox ||
                rememberCheckbox.checked;

            if (!email) {

                if (loginError) {
                    loginError.textContent =
                        "請輸入 Email。";
                }

                return;

            }

            if (loginBtn) {
                loginBtn.disabled = true;
                loginBtn.textContent = "登入中…";
            }

            try {

                /*
                 * 明確指定 Firebase 使用瀏覽器本機持續登入。
                 * 使用者主動「登出」後才會回到登入畫面。
                 */
                await setPersistence(
                    auth,
                    browserLocalPersistence
                );

                await signInWithEmailAndPassword(
                    auth,
                    email,
                    loginPassword.value
                );

                if (shouldRemember) {
                    saveLoginAccount(email);
                }

                loginPassword.value = "";

            }

            catch (error) {

                console.error(
                    "Firebase Login Error:",
                    error
                );

                if (loginError) {

                    loginError.textContent =
                        getLoginErrorMessage(
                            error.code
                        );

                }

            }

            finally {

                if (loginBtn) {

                    loginBtn.disabled = false;

                    loginBtn.textContent =
                        "登入系統";

                }

            }

        }
    );

}


/* =========================================================
登入錯誤
========================================================= */

function getLoginErrorMessage(code) {

    switch (code) {

        case "auth/invalid-credential":
            return "Email 或密碼錯誤。";

        case "auth/user-not-found":
            return "找不到這個帳號。";

        case "auth/wrong-password":
            return "密碼錯誤。";

        case "auth/invalid-email":
            return "Email 格式不正確。";

        case "auth/too-many-requests":
            return "嘗試次數過多，請稍後再試。";

        case "auth/network-request-failed":
            return "網路連線失敗，請確認網路。";

        case "auth/operation-not-allowed":
            return "Firebase 尚未啟用 Email / Password 登入。";

        default:
            return "登入失敗，請確認帳號與密碼。";

    }

}


/* =========================================================
登出
========================================================= */

if (logoutBtn) {

    logoutBtn.addEventListener(
        "click",
        async function () {

            if (
                !confirm(
                    "確定要登出 Yao 嗎？"
                )
            ) {
                return;
            }

            try {

                await signOut(auth);

            }

            catch (error) {

                console.error(error);

                toast("登出失敗");

            }

        }
    );

}


/* =========================================================
Firebase 登入持續保存
========================================================= */

setPersistence(
    auth,
    browserLocalPersistence
).catch(
    error => {
        console.warn(
            "YAO：無法啟用本機登入持續保存",
            error
        );
    }
);


/* =========================================================
Firebase 登入狀態
========================================================= */

onAuthStateChanged(
    auth,
    async function (user) {

        if (user) {

            currentUser =
                user;

            console.log(
                "YAO：登入成功",
                currentUser.uid
            );

            if (loginScreen) {

                loginScreen.classList.add(
                    "hidden"
                );

            }

            if (system) {

                system.classList.remove(
                    "hidden"
                );

            }

            /*
             * 每次登入都確認提醒 UI。
             */
            ensureReminderUI();

            /*
             * 建立提醒中心。
             */
            ensureReminderNav();

            /*
             * 啟動提醒檢查。
             */
            startReminderChecker();

            /*
             * 啟動 Firebase 即時資料。
             */
            await startRealtimeData();

        }

        else {

            currentUser = null;

            stopRealtimeData();

            stopReminderChecker();

            reminderPopupQueue = [];

            closeReminderPopup(true);

            if (system) {

                system.classList.add(
                    "hidden"
                );

            }

            if (loginScreen) {

                loginScreen.classList.remove(
                    "hidden"
                );

            }

        }

    }
);


/* =========================================================
建立即時資料
========================================================= */

async function startRealtimeData() {

    administration.reset();

    dataReady = false;

    projectsReady = false;

    itemsReady = false;

    items = [];

    setProjects([]);

    inboxNotes = [];


    if (unsubscribeProjects) {

        unsubscribeProjects();

        unsubscribeProjects = null;

    }


    if (unsubscribeItems) {

        unsubscribeItems();

        unsubscribeItems = null;

    }


    if (unsubscribeInboxNotes) {

        unsubscribeInboxNotes();

        unsubscribeInboxNotes = null;

    }


    unsubscribeProjects =
        onSnapshot(
            userCollection("projects"),

            snapshot => {

                setProjects(
                    snapshot.docs.map(
                        docItem => ({

                            id:
                                docItem.id,

                            ...docItem.data()

                        })
                    )
                );

                projectsReady = true;

                administration.onProjectsChanged();

                console.log(
                    "YAO：案場資料同步完成",
                    projects.length
                );

                updateDataReady();

            },

            error => {

                console.error(
                    "案場同步失敗:",
                    error
                );
                syncDenied(error);

                toast(
                    "案場資料讀取失敗"
                );

            }
        );


    unsubscribeItems =
        onSnapshot(
            userCollection("items"),

            snapshot => {

                items =
                    snapshot.docs.map(
                        docItem => ({

                            id:
                                docItem.id,

                            ...docItem.data()

                        })
                    );

                itemsReady = true;

                console.log(
                    "YAO：工作資料同步完成",
                    items.length
                );

                updateDataReady();

            },

            error => {

                console.error(
                    "工作同步失敗:",
                    error
                );
                syncDenied(error);

                toast(
                    "工作資料讀取失敗"
                );

            }
        );


    unsubscribeInboxNotes =
        onSnapshot(
            userCollection("inboxNotes"),

            snapshot => {

                inboxNotes =
                    snapshot.docs
                        .map(docItem => ({
                            id: docItem.id,
                            ...docItem.data()
                        }))
                        .sort((a, b) =>
                            Number(b.createdAt || 0) - Number(a.createdAt || 0)
                        );

                updateInboxNavCount();
                if (dataReady && ["dashboard", "inbox", "records"].includes(currentPage)) {
                    scheduleRender();
                }
},

            error => {
                console.error("待整理同步失敗:", error); syncDenied(error);
                toast("待整理資料讀取失敗");
            }
        );

}


/* =========================================================
確認 Firebase 資料完成
========================================================= */

function updateDataReady() {

    if (
        projectsReady &&
        itemsReady
    ) {

        dataReady = true;

        console.log(
            "YAO：Firebase 資料全部準備完成"
        );

        scheduleRender();

        checkDueReminders();

    }

}


/* =========================================================
停止即時資料
========================================================= */

function stopRealtimeData() {

    administration.reset();

    if (unsubscribeProjects) {

        unsubscribeProjects();

        unsubscribeProjects = null;

    }


    if (unsubscribeItems) {

        unsubscribeItems();

        unsubscribeItems = null;

    }


    if (unsubscribeInboxNotes) {

        unsubscribeInboxNotes();

        unsubscribeInboxNotes = null;

    }


    items = [];

    setProjects([]);

    inboxNotes = [];

    pendingInboxNoteId = null;

    updateInboxNavCount();

    dataReady = false;

    projectsReady = false;

    itemsReady = false;

}


/* =========================================================
找案場
========================================================= */

function getProject(id) {
    return projectById.get(String(id));
}


/* =========================================================
類型 CSS
========================================================= */

function typeClass(type) {

    if (type === "查驗")
        return "red";

    if (type === "進料")
        return "blue";

    if (type === "出貨")
        return "orange";

    if (type === "人員")
        return "green";

    return "";

}


/* =========================================================
搜尋
========================================================= */

function filteredItems() {

    const input =
        document.querySelector(
            "#searchInput"
        );

    if (!input)
        return items;

    const search =
        input.value
            .trim()
            .toLowerCase();

    if (!search)
        return items;

    return items.filter(
        function (item) {

            const project =
                getProject(
                    item.projectId
                );

            return [

                project?.name || "",
                project?.code || "",
                item.title || "",
                item.note || "",
                item.type || ""

            ]
                .join(" ")
                .toLowerCase()
                .includes(search);

        }
    );

}


/* =========================================================
主 Render
========================================================= */

// 合併同一幀內多次資料同步觸發的重畫，避免整頁 innerHTML 連續重建。
function scheduleRender() {
    if (renderFrame !== null) return;
    renderFrame = requestAnimationFrame(() => {
        renderFrame = null;
        render();
    });
}

function render() {
    if (renderFrame !== null) {
        cancelAnimationFrame(renderFrame);
        renderFrame = null;
    }

    window.dispatchEvent(new Event('yao:before-render'));

    updateInboxNavCount();


    if (!currentUser)
        return;

    if (!dataReady) {

        if (app) {

            app.innerHTML = `

                <div class="card loading-card">

                    <div class="loading-spinner">
                        ⏳
                    </div>

                    <h3>
                        正在載入雲端資料…
                    </h3>

                    <div class="muted">
                        正在與 Firebase 同步
                    </div>

                </div>

            `;

        }

        return;

    }


    ensureReminderNav();


    const titles = {

        dashboard:
            "今天",

        administration:
            "行政",

        calendar:
            "行事曆",

        projects:
            "案場",

        logistics:
            "進料 / 出貨",

        people:
            "人員安排",

        inspection:
            "查驗",

        records:
            "工作紀錄",

        inbox:
            "隨手記",

        reminders:
            "提醒中心"

    };


    const pageTitle =
        document.querySelector(
            "#pageTitle"
        );


    if (pageTitle) {

        pageTitle.textContent =
            titles[currentPage];

    }


    document
        .querySelectorAll(".nav-item")
        .forEach(
            function (button) {

                button.classList.toggle(
                    "active",
                    button.dataset.page ===
                    currentPage
                );

            }
        );


    const data =
        filteredItems();

    if (currentPage === "administration") {
        administration.render();
    }


    if (
        currentPage ===
        "dashboard"
    ) {
        renderDashboard(data);
    }


    if (
        currentPage ===
        "calendar"
    ) {
        renderCalendar(data);
    }


    if (
        currentPage ===
        "projects"
    ) {
        renderProjects();
    }


    if (
        currentPage ===
        "logistics"
    ) {
        renderListPage(
            data.filter(
                x =>
                    x.type === "進料" ||
                    x.type === "出貨"
            ),
            "物流"
        );
    }


    if (
        currentPage ===
        "people"
    ) {
        renderListPage(
            data.filter(
                x =>
                    x.type === "人員"
            ),
            "人員安排"
        );
    }


    if (
        currentPage ===
        "inspection"
    ) {
        renderListPage(
            data.filter(
                x =>
                    x.type === "查驗"
            ),
            "查驗"
        );
    }


    if (
        currentPage ===
        "records"
    ) {
        renderListPage(data, "工作紀錄");
    }


    if (
        currentPage ===
        "inbox"
    ) {
        renderInbox();
    }


    if (
        currentPage ===
        "reminders"
    ) {
        renderReminders();
    }

    window.dispatchEvent(new Event('yao:rendered'));
}


/* =========================================================
切換頁面
========================================================= */

function goToPage(page) {

    if (!page)
        return;

    currentPage =
        page;

    render();

}


/* =========================================================
待整理 / 快速筆記
========================================================= */

function updateInboxNavCount() {

    const badge =
        document.querySelector("#inboxNavCount");

    if (!badge)
        return;

    const count = inboxNotes.length;

    badge.textContent = String(count);
    badge.classList.toggle("hidden", count === 0);

}


function formatInboxCreatedAt(value) {

    const date = new Date(Number(value || 0));

    if (Number.isNaN(date.getTime()))
        return "";

    return date.toLocaleString("zh-TW", {
        month: "2-digit",
        day: "2-digit",
        hour: "2-digit",
        minute: "2-digit",
        hour12: false
    });

}


function renderInbox() {

    if (!app)
        return;

    app.innerHTML = `
        <div class="inbox-toolbar">
            <div>
                <h2>隨手記</h2>
                <div class="muted">
                    原文先留下，需要交辦時再整理成正式工作。
                </div>
            </div>

            <button class="btn primary" onclick="openInboxModal()">
                ＋ 快速記一下
            </button>
        </div>

        ${
            inboxNotes.length === 0
            ? `
                <div class="card inbox-empty">
                    <div class="inbox-empty-icon">✓</div>
                    <h3>目前沒有待整理事項</h3>
                    <div class="muted">臨時想到事情時，按「快速記一下」即可。</div>
                </div>
            `
            : `
                <div class="inbox-list">
                    ${inboxNotes.map(note => `
                        <div class="card inbox-note-card">
                            <div class="inbox-note-main">
                                <div class="inbox-note-time">
                                    ${esc(formatInboxCreatedAt(note.createdAt))}
                                </div>
                                <div class="inbox-note-text">
                                    ${esc(note.text || "")}
                                </div>
                            </div>

                            <div class="row-actions">
                                <button
                                    class="mini-btn"
                                    onclick="organizeInboxNote('${esc(note.id)}')"
                                >
                                    整理
                                </button>
                                <button
                                    class="mini-btn delete"
                                    onclick="deleteInboxNote('${esc(note.id)}')"
                                >
                                    刪除
                                </button>
                            </div>
                        </div>
                    `).join("")}
                </div>
            `
        }
    `;

}


function setMobileQuickNoteVisibility(hidden) {

    const button =
        document.querySelector(
            "#mobileQuickNoteBtn"
        );

    if (!button)
        return;

    button.classList.toggle(
        "is-hidden",
        Boolean(hidden)
    );

}


function fitQuickNoteViewport() {
    const viewport = window.visualViewport;
    document.documentElement.style.setProperty('--quick-note-top', `${viewport?.offsetTop || 0}px`);
    document.documentElement.style.setProperty('--quick-note-height', `${viewport?.height || window.innerHeight}px`);
}
window.visualViewport?.addEventListener('resize', fitQuickNoteViewport);
window.visualViewport?.addEventListener('scroll', fitQuickNoteViewport);
window.addEventListener('resize', fitQuickNoteViewport);

function openInboxModal() {
    if (currentPage === 'administration') { administration.openNew(); return; }


    const modal =
        document.querySelector("#inboxModal");

    const form =
        document.querySelector("#inboxForm");

    if (!modal)
        return;

    if (form)
        form.reset();

    fitQuickNoteViewport();
    setMobileQuickNoteVisibility(true);

    modal.classList.remove("hidden");

    document.body.classList.add(
        "inbox-modal-open"
    );

    setTimeout(() => {

        const field =
            document.querySelector(
                "#inboxText"
            );

        field?.focus({
            preventScroll: true
        });

    }, 80);

}


function closeInboxModal() {

    document
        .querySelector("#inboxModal")
        ?.classList.add("hidden");

    document.body.classList.remove(
        "inbox-modal-open"
    );

    setMobileQuickNoteVisibility(false);

}


async function deleteInboxNote(id) {

    if (!id || !currentUser)
        return;

    if (!confirm("確定刪除這筆待整理紀錄嗎？"))
        return;

    try {

        await quickWrite(deleteDoc(
            doc(
                db,
                "users",
                currentUser.uid,
                "inboxNotes",
                String(id)
            )
        ));

        toast("待整理紀錄已刪除");

    }
    catch (error) {

        console.error("待整理刪除失敗:", error);
        toast("待整理紀錄刪除失敗");

    }

}


function organizeInboxNote(id) {

    const note =
        inboxNotes.find(row => String(row.id) === String(id));

    if (!note)
        return;

    pendingInboxNoteId = String(note.id);

    openItemModal(null, null, note.text || "");

    if (note.captureSource === 'quick') {
        const set = (id,value) => { const field=document.getElementById(id); if(field) field.value=value; };
        set('itemProject',note.projectId || '');
        set('itemDate',note.date || '');
        set('itemTime',note.time || '');
        set('itemType',note.type || '紀錄');
        set('itemReminder','none');
        set('itemNote',note.reminderRequest ? '提醒要求（尚未設定）：'+note.reminderRequest : '');
        document.getElementById('itemOneHourReminder').checked=false;
        document.getElementById('itemAtTimeReminder').checked=false;
    }

}


async function removePendingInboxNoteAfterSave() {

    if (!pendingInboxNoteId || !currentUser)
        return;

    const id = pendingInboxNoteId;
    pendingInboxNoteId = null;

    try {

        await quickWrite(deleteDoc(
            doc(
                db,
                "users",
                currentUser.uid,
                "inboxNotes",
                id
            )
        ));

    }
    catch (error) {

        console.warn("正式工作已新增，但待整理原稿刪除失敗:", error);
        toast("工作已新增；待整理原稿請稍後手動刪除");

    }

}


/* =========================================================
儀表板
========================================================= */

function homeGreeting() {
    const hour = new Date().getHours();
    if (hour < 5) return "夜深了";
    if (hour < 11) return "早安";
    if (hour < 14) return "午安";
    if (hour < 18) return "下午好";
    return "晚安";
}

function homeTaskIcon(item) {
    const type = String(item.type || "");
    if (type.includes("查驗")) return ["🧾", "yh-i2"];
    if (type.includes("進料") || type.includes("出貨")) return ["📦", "yh-i5"];
    if (type.includes("人員")) return ["👷", "yh-i3"];
    if (type.includes("紀錄")) return ["📝", "yh-i4"];
    return ["🔧", "yh-i1"];
}

function homeTaskCard(item) {
    const project = getProject(item.projectId);
    const [icon, iconClass] = homeTaskIcon(item);
    const meta = [project?.name || "未指定案場", item.type || "工作", item.note ? String(item.note).trim() : ""]
        .filter(Boolean).join(" · ");
    return `
        <div class="yh-task ${item.done ? "is-done" : ""}" role="button" tabindex="0"
             onclick="toggleDone('${esc(item.id)}')"
             onkeydown="if(event.key==='Enter'||event.key===' '){event.preventDefault();toggleDone('${esc(item.id)}')}"
             aria-label="${item.done ? "恢復" : "完成"} ${esc(item.title)}">
            <span class="yh-ic ${iconClass}" aria-hidden="true">${icon}</span>
            <span class="yh-task-body">
                <b>${esc(item.title)}</b>
                <small>${esc(meta)}</small>
            </span>
            ${item.time ? `<span class="yh-time">${esc(item.time)}</span>` : ""}
            <button type="button" class="yh-edit" onclick="event.stopPropagation();editItem('${esc(item.id)}')">編輯</button>
            <span class="yh-check" aria-hidden="true">${item.done ? "✓" : ""}</span>
        </div>`;
}

/* 語音記錄：明確 overlay（聆聽中／即時文字／完成／取消）＋ timeout，任何路徑都清乾淨。
   iOS Safari 辨識不穩：失敗一次就記住，之後直接開快速記錄用鍵盤麥克風，不再讓使用者卡。 */
let voiceSession = null;
const VOICE_UNRELIABLE_KEY = "yao-voice-unreliable";
function voiceIsIOS() {
    return /iPad|iPhone|iPod/.test(navigator.userAgent || "") ||
        (navigator.platform === "MacIntel" && navigator.maxTouchPoints > 1);
}
function voiceFallback(message) {
    openInboxModal();
    toast(message || "可用鍵盤上的麥克風講，我幫你轉成文字");
}
function voiceOverlay() {
    let el = document.querySelector("#yhVoiceOverlay");
    if (el) return el;
    el = document.createElement("div");
    el.id = "yhVoiceOverlay";
    el.className = "yh-voice hidden";
    el.setAttribute("role", "dialog");
    el.setAttribute("aria-modal", "true");
    el.setAttribute("aria-label", "語音記錄");
    el.innerHTML = `
        <div class="yh-voice-card">
            <div class="yh-voice-mic" aria-hidden="true">🎙️</div>
            <h3>聆聽中…</h3>
            <p class="yh-voice-hint">直接說話，講完按「完成」。不想錄了按「取消」。</p>
            <div class="yh-voice-text" id="yhVoiceText" aria-live="polite">還沒聽到聲音…</div>
            <div class="yh-voice-actions">
                <button type="button" class="yh-voice-cancel" id="yhVoiceCancel">取消</button>
                <button type="button" class="yh-voice-done" id="yhVoiceDone">完成</button>
            </div>
        </div>`;
    document.body.appendChild(el);
    el.querySelector("#yhVoiceCancel").addEventListener("click", () => endVoiceSession("cancel"));
    el.querySelector("#yhVoiceDone").addEventListener("click", () => endVoiceSession("done"));
    el.addEventListener("click", event => { if (event.target === el) endVoiceSession("cancel"); });
    return el;
}
function cleanupVoiceSession(session) {
    clearTimeout(session.noSpeechTimer);
    clearTimeout(session.totalTimer);
    voiceOverlay().classList.add("hidden");
    document.body.classList.remove("yh-voice-open");
    if (voiceSession === session) voiceSession = null;
}
function endVoiceSession(reason, errorCode) {
    const session = voiceSession;
    if (!session || session.ended) return;
    session.ended = true;
    const text = `${session.finalText}${session.interimText}`.trim();
    cleanupVoiceSession(session);
    try { reason === "done" ? session.recognition.stop() : session.recognition.abort(); } catch {}
    if (reason === "cancel") { toast("已取消語音記錄"); return; }
    if (reason === "done" || reason === "ended") {
        if (text) {
            openInboxModal();
            const field = document.querySelector("#inboxText");
            if (field) {
                field.value = text;
                field.dispatchEvent(new Event("input", { bubbles: true }));
                field.focus({ preventScroll: true });
            }
        } else if (reason === "done") {
            voiceFallback("沒聽到內容，先用鍵盤麥克風講也可以");
        }
        return;
    }
    // error / timeout：iOS 或嚴重錯誤記住不可靠，下次直接 fallback
    const serious = ["not-allowed", "service-not-allowed", "audio-capture", "network"].includes(errorCode);
    if (voiceIsIOS() || serious) {
        try { localStorage.setItem(VOICE_UNRELIABLE_KEY, "1"); } catch {}
    }
    if (reason === "timeout") voiceFallback("語音等太久先停了，可用鍵盤上的麥克風講");
    else if (errorCode === "not-allowed" || errorCode === "service-not-allowed")
        voiceFallback("麥克風未授權，可用鍵盤上的麥克風講");
    else if (text) { // 已有文字就保留，不要白講
        openInboxModal();
        const field = document.querySelector("#inboxText");
        if (field) { field.value = text; field.dispatchEvent(new Event("input", { bubbles: true })); }
    } else voiceFallback("語音辨識沒成功，可用鍵盤上的麥克風講");
}
function homeVoiceRecord() {
    if (voiceSession) { voiceOverlay().classList.remove("hidden"); return; }
    const Recognition = window.SpeechRecognition || window.webkitSpeechRecognition;
    let unreliable = false;
    try { unreliable = localStorage.getItem(VOICE_UNRELIABLE_KEY) === "1"; } catch {}
    if (!Recognition || unreliable) {
        voiceFallback(unreliable ? "這台裝置語音辨識不穩，改用鍵盤上的麥克風講" : undefined);
        return;
    }
    const recognition = new Recognition();
    recognition.lang = "zh-TW";
    recognition.interimResults = true;
    recognition.continuous = true;
    recognition.maxAlternatives = 1;
    const session = { recognition, finalText: "", interimText: "", ended: false, heard: false,
        noSpeechTimer: null, totalTimer: null };
    voiceSession = session;
    const overlay = voiceOverlay();
    overlay.querySelector("#yhVoiceText").textContent = "還沒聽到聲音…";
    overlay.classList.remove("hidden");
    document.body.classList.add("yh-voice-open");
    const armNoSpeech = () => {
        clearTimeout(session.noSpeechTimer);
        session.noSpeechTimer = setTimeout(() => endVoiceSession("timeout"), 8000);
    };
    armNoSpeech();
    session.totalTimer = setTimeout(() => endVoiceSession(session.heard ? "done" : "timeout"), 20000);
    recognition.onspeechstart = () => { session.heard = true; armNoSpeech(); };
    recognition.onresult = event => {
        session.heard = true;
        armNoSpeech();
        let interim = "";
        for (let i = event.resultIndex; i < event.results.length; i++) {
            const result = event.results[i];
            const transcript = result[0]?.transcript || "";
            if (result.isFinal) session.finalText += transcript;
            else interim += transcript;
        }
        session.interimText = interim;
        const shown = `${session.finalText}${interim}`.trim();
        overlay.querySelector("#yhVoiceText").textContent = shown || "還沒聽到聲音…";
    };
    recognition.onerror = event => {
        if (event.error === "aborted") { if (!session.ended) endVoiceSession("cancel"); return; }
        endVoiceSession("error", event.error);
    };
    recognition.onend = () => { if (!session.ended) endVoiceSession(session.heard || session.finalText ? "ended" : "timeout"); };
    try { recognition.start(); }
    catch {
        session.ended = true;
        cleanupVoiceSession(session);
        try { localStorage.setItem(VOICE_UNRELIABLE_KEY, "1"); } catch {}
        voiceFallback("語音辨識啟動失敗，可用鍵盤上的麥克風講");
    }
}

/* 今日收尾：彙整今日完成／未結／本機照片，產生文字複製到剪貼簿。 */
async function homeCloseout() {
    const todayItems = items.filter(x => x.date === isoToday);
    const done = todayItems.filter(x => x.done);
    const open = todayItems.filter(x => !x.done);
    const overdue = items.filter(x => !x.done && x.date && x.date < isoToday);
    const tomorrow = addDaysFromISO(isoToday, 1);
    const tomorrowItems = items
        .filter(x => !x.done && x.date === tomorrow)
        .sort((a, b) => String(a.time || "").localeCompare(String(b.time || "")));
    let photoText = "本機照片：0 張";
    try {
        const summary = await window.YaoWorkCamera?.summaryOn?.(isoToday);
        if (summary) {
            const parts = Object.entries(summary.byCategory || {})
                .map(([category, count]) => `${category} ${count} 張`).join("、");
            photoText = `本機照片：${summary.count} 張${parts ? `（${parts}）` : ""}`;
        }
    } catch {}
    const line = item => {
        const project = getProject(item.projectId)?.name || "未指定案場";
        return `- ${item.time ? item.time + " " : ""}[${project}] ${item.title}${item.note ? `（${String(item.note).trim()}）` : ""}`;
    };
    const text = [
        `【今日收尾 ${isoToday.replaceAll("-", "/")}】`,
        "",
        `✅ 今日完成（${done.length}）`,
        ...(done.length ? done.map(line) : ["- 無"]),
        "",
        `⏳ 今日未結（${open.length}）`,
        ...(open.length ? open.map(line) : ["- 無"]),
        ...(overdue.length ? ["", `⚠️ 逾期未結（${overdue.length}）`, ...overdue.slice(0, 10).map(line)] : []),
        "",
        `📷 ${photoText}`,
        `📥 待整理：${inboxNotes.length} 筆`,
        "",
        `🔜 明天（${tomorrow.replaceAll("-", "/")}，${tomorrowItems.length} 件）`,
        ...(tomorrowItems.length ? tomorrowItems.map(line) : ["- 尚無安排"])
    ].join("\n");
    try {
        await navigator.clipboard.writeText(text);
        toast("今日收尾已複製，可貼給 Claude 或 LINE");
    } catch {
        if (navigator.share) {
            try { await navigator.share({ text }); return; } catch {}
        }
        toast("複製失敗，請確認瀏覽器剪貼簿權限");
    }
}

let dashboardSig = "";
function renderDashboard(data) {
    // Firestore 同步常送來內容相同的 snapshot；簽章沒變就跳過整頁 innerHTML 重建，減少頓挫。
    const sig = [isoToday, new Date().getHours(), inboxNotes.length, inboxNotes[0]?.text || "",
        projects.map(p => p.id + p.name).join("|"),
        items.map(x => [x.id, x.date, x.time, x.done ? 1 : 0, x.title, x.projectId, x.type, x.note].join(":")).join("|")
    ].join("#");
    if (sig === dashboardSig && app.querySelector(".yh-home")) return;
    dashboardSig = sig;
    const byTime = (a, b) => String(a.time || "99:99").localeCompare(String(b.time || "99:99"));
    const todayItems = items.filter(x => x.date === isoToday)
        .sort((a, b) => Number(a.done) - Number(b.done) || byTime(a, b));
    const doneCount = todayItems.filter(x => x.done).length;
    const percent = todayItems.length ? Math.round(doneCount / todayItems.length * 100) : 0;
    const tomorrow = addDaysFromISO(isoToday, 1);
    const overdue = items.filter(x => !x.done && x.date && x.date < isoToday);
    const inspectionsSoon = items
        .filter(x => !x.done && String(x.type || "").includes("查驗") && (x.date === isoToday || x.date === tomorrow))
        .sort((a, b) => String(a.date + (a.time || "")).localeCompare(String(b.date + (b.time || ""))));
    const upcoming = items
        .filter(x => !x.done && x.date > isoToday)
        .sort((a, b) => String(a.date + (a.time || "")).localeCompare(String(b.date + (b.time || ""))))
        .slice(0, 3);
    const reminderCount = items.filter(x => !x.done && x.date >= isoToday && getReminderTimes(x).length > 0).length;

    const now = new Date();
    const weekday = ["週日", "週一", "週二", "週三", "週四", "週五", "週六"][now.getDay()];
    const dateText = `${now.getMonth() + 1} 月 ${now.getDate()} 日 ${weekday}`;
    const projectCounts = new Map();
    todayItems.forEach(x => projectCounts.set(String(x.projectId), (projectCounts.get(String(x.projectId)) || 0) + 1));
    const mainProjectId = [...projectCounts.entries()].sort((a, b) => b[1] - a[1])[0]?.[0];
    const mainProject = mainProjectId ? getProject(mainProjectId)?.name : "";
    const heroSub = todayItems.length
        ? `今天 ${todayItems.length} 件事${inspectionsSoon.length ? "，先把查驗準備好" : ""}。`
        : "今天還沒有安排，想到什麼先記下來。";

    let alert = "";
    if (inspectionsSoon.length) {
        const first = inspectionsSoon[0];
        const when = first.date === isoToday ? "今天" : "明天";
        alert = `
            <button type="button" class="yh-alert" onclick="goToPage('inspection')">
                <span class="yh-alert-ic" aria-hidden="true">🧾</span>
                <span><b>${when}有查驗${inspectionsSoon.length > 1 ? `（共 ${inspectionsSoon.length} 件）` : ""}</b>
                <span>${esc(first.time ? first.time + " " : "")}${esc(getProject(first.projectId)?.name || "")} ${esc(first.title)}，先確認清單與材料。</span></span>
            </button>`;
    } else if (overdue.length) {
        alert = `
            <button type="button" class="yh-alert" onclick="goToPage('records')">
                <span class="yh-alert-ic" aria-hidden="true">⚠️</span>
                <span><b>有 ${overdue.length} 件逾期未結</b>
                <span>最舊的是 ${esc(overdue.reduce((old, x) => String(x.date) < String(old.date) ? x : old, overdue[0]).title)}，今天順手清掉。</span></span>
            </button>`;
    }

    app.innerHTML = `
    <div class="yh-home">
        <section class="yh-hero">
            <div class="yh-hero-row">
                <div>
                    <small>${esc(dateText)}${mainProject ? ` · ${esc(mainProject)}` : ""}</small>
                    <h2>${esc(homeGreeting())} ☀️</h2>
                    <p>${esc(heroSub)}</p>
                </div>
                <button type="button" class="yh-bell" onclick="goToPage('reminders')" aria-label="提醒中心">🔔${reminderCount ? "<i></i>" : ""}</button>
            </div>
            <svg class="yh-skyline" viewBox="0 0 430 54" preserveAspectRatio="none" width="100%" height="54" aria-hidden="true"><path d="M0 54V34h34V18h22v16h28V8h30v26h34V22h24v12h36V12h28v22h32V26h26v8h34V16h28v18h30v20z" fill="#08302e"/></svg>
        </section>
        <div class="yh-body">
            ${alert}
            <section class="yh-progress" ${alert ? "" : 'style="margin-top:14px"'}>
                <div class="yh-ring" style="--p:${percent}"><i>${percent}%</i></div>
                <div>
                    <b>今日進度</b>
                    <p>${todayItems.length
                        ? (doneCount === todayItems.length
                            ? "全部完成，今天可以安心收尾了。"
                            : `已完成 ${doneCount} / ${todayItems.length}，照這個節奏傍晚能收尾。`)
                        : "今天沒有安排事項，可以先用下面快速記錄。"}</p>
                </div>
            </section>

            <div class="yh-sec"><h3>今日工作</h3><span>點卡片打勾完成</span></div>
            ${todayItems.length
                ? todayItems.map(homeTaskCard).join("")
                : `<div class="yh-empty">今天沒有安排事項。<br>現場想到什麼，用下面快速記錄先丟進來。</div>`}

            <div class="yh-quick">
                <button type="button" class="yh-q1" onclick="window.YaoWorkCamera?.open()"><span aria-hidden="true">📷</span>工作拍照</button>
                <button type="button" class="yh-q2" onclick="homeVoiceRecord()"><span aria-hidden="true">🎙️</span>語音記錄</button>
                <button type="button" class="yh-q3" onclick="openInboxModal()"><span aria-hidden="true">✏️</span>快速記錄</button>
            </div>
            <button type="button" class="yh-close" onclick="homeCloseout()">🌙 今日收尾 · 產生日誌素材</button>

            <button type="button" class="yh-strip" onclick="goToPage('inbox')">
                <span aria-hidden="true">📥</span>
                <span><b>待整理 ${inboxNotes.length} 筆</b>
                <small>${inboxNotes.length ? esc((inboxNotes[0]?.text || "").replace(/\s+/g, " ").slice(0, 60)) : "臨時想到的事情，可以先快速記在這裡。"}</small></span>
                <span class="yh-arrow">查看 →</span>
            </button>

            ${upcoming.length ? `
            <section class="yh-upcoming">
                <div class="yh-sec"><h3>接下來</h3><span>之後的安排</span></div>
                ${upcoming.map(item => {
                    const [icon, iconClass] = homeTaskIcon(item);
                    return `
                    <div class="yh-task" role="button" tabindex="0" onclick="editItem('${esc(item.id)}')"
                         onkeydown="if(event.key==='Enter'||event.key===' '){event.preventDefault();editItem('${esc(item.id)}')}">
                        <span class="yh-ic ${iconClass}" aria-hidden="true">${icon}</span>
                        <span class="yh-task-body"><b>${esc(item.title)}</b>
                        <small>${esc(getProject(item.projectId)?.name || "未指定案場")} · ${esc(item.type || "工作")}</small></span>
                        <span class="yh-time">${esc(formatDate(item.date))}${item.time ? " " + esc(item.time) : ""}</span>
                    </div>`;
                }).join("")}
            </section>` : ""}
        </div>
    </div>`;
}


/* =========================================================
工作資料列
========================================================= */

function itemRow(item) {

    const project =
        getProject(
            item.projectId
        );


    if (!project)
        return "";


    const metaLine =
        `${project.code} ｜ ${project.name} ・ ${formatDate(item.date)} ${item.time || ""}`;

    const noteText =
        String(item.note || "").trim();


    return `

        <div class="list-row compact-item-row">

            <div class="list-main compact-item-main">

                <strong>
                    ${esc(item.title)}
                </strong>

                <span class="compact-item-meta">
                    ${esc(metaLine)}
                </span>

                ${
                    noteText
                    ? `
                        <span class="compact-item-note">
                            ${esc(noteText)}
                        </span>
                    `
                    : ""
                }

            </div>


            <div class="row-actions desktop-item-actions">

                <span
                    class="tag ${typeClass(item.type)}"
                >
                    ${esc(item.type)}
                </span>

                <button
                    class="mini-btn"
                    onclick="editItem('${item.id}')"
                >
                    ✏️ 編輯
                </button>

                <button
                    class="mini-btn"
                    onclick="shareItem('${item.id}')"
                >
                    📤 分享
                </button>

                <button
                    class="mini-btn"
                    onclick="toggleDone('${item.id}')"
                >
                    ${
                        item.done
                        ?
                        "恢復"
                        :
                        "完成"
                    }
                </button>

                <button
                    class="mini-btn delete"
                    onclick="deleteItem('${item.id}')"
                >
                    🗑️
                </button>

            </div>


            <div class="mobile-item-actions">

                <span
                    class="tag ${typeClass(item.type)}"
                >
                    ${esc(item.type)}
                </span>

                <button
                    class="mini-btn mobile-done-btn${item.done ? " is-done" : ""}"
                    onclick="toggleDone('${item.id}')"
                >
                    ${
                        item.done
                        ?
                        "恢復"
                        :
                        "完成"
                    }
                </button>

                <details class="item-more-menu">
                    <summary
                        class="mini-btn item-more-btn"
                        aria-label="更多操作"
                    >
                        •••
                    </summary>

                    <div class="item-more-popover">
                        <button
                            type="button"
                            onclick="editItem('${item.id}'); this.closest('details').removeAttribute('open')"
                        >
                            ✏️ 編輯
                        </button>

                        <button
                            type="button"
                            onclick="shareItem('${item.id}'); this.closest('details').removeAttribute('open')"
                        >
                            📤 分享
                        </button>

                        <button
                            type="button"
                            class="danger"
                            onclick="deleteItem('${item.id}'); this.closest('details').removeAttribute('open')"
                        >
                            🗑️ 刪除
                        </button>
                    </div>
                </details>

            </div>

        </div>

    `;

}


/* =========================================================
一般列表
========================================================= */

// 工作紀錄／進料出貨／人員／查驗：和工務首頁同樣的兩行卡片。
// 左邊圓圈或往右滑完成；點卡片展開編輯、分享、刪除。
// 預設只看未完成，舊的已完成不會整片跑出來；會記住上次選的篩選。
let fieldListFilter = (()=>{try{return localStorage.getItem('YAO_LIST_FILTER')||'open'}catch{return 'open'}})();
let fieldListLimit = 30;
const fieldListOpen = new Set();
function renderListPage(data,title) {
    const query=String(document.getElementById('searchInput')?.value||'').trim().toLowerCase();
    const notes=currentPage==='records'?inboxNotes.filter(n=>[n.text,n.date,getProject(n.projectId)?.name].join(' ').toLowerCase().includes(query)).map(n=>({...n,title:n.text,sourceNote:true,captureKind:n.captureKind||'note'})):[];
    const rows=[...data,...notes];
    const listRow=r=>{
        const id=esc(r.id),key=(r.sourceNote?'note:':'item:')+r.id;
        const actions=r.sourceNote
            ?`<button type="button" data-note-inline="${id}">編輯</button><button type="button" data-note-organize="${id}">整理成工作</button><button type="button" data-row-copy="${esc(key)}">複製文字</button>`
            :`<button type="button" onclick="editItem('${id}')">編輯</button><button type="button" onclick="shareItem('${id}')">分享</button><button type="button" class="danger" onclick="deleteItem('${id}')">刪除</button>`;
        return rowCard(r,{edit:r.sourceNote?`data-note-inline="${id}"`:`onclick="editItem('${id}')"`,source:r.sourceNote?'note':'item',key,project:getProject(r.projectId)?.name||'',kind:r.sourceNote?(r.captureKind==='task'?'待辦':'隨手記'):r.type,open:fieldListOpen.has(key),expandAttr:'data-row-expand',check:r.sourceNote?`data-note-done="${id}"`:`data-row-done="${id}"`,actions});
    };
    app.innerHTML = fieldList(rows,title,listRow,fieldListFilter,{limit:fieldListLimit});
    const rerender=()=>renderListPage(data,title);
    app.querySelectorAll('[data-field-list]').forEach(button => button.addEventListener('click', () => {
        fieldListFilter = button.dataset.fieldList;
        try{localStorage.setItem('YAO_LIST_FILTER',fieldListFilter)}catch{}
        fieldListLimit = 30;
        rerender();
        app.querySelector('[data-field-list="'+fieldListFilter+'"]')?.focus({preventScroll:true});
    }));
    app.querySelector('[data-field-more]')?.addEventListener('click',()=>{fieldListLimit+=30;rerender()});
    app.querySelectorAll('[data-row-expand]').forEach(body=>{
        const toggle=()=>{const k=body.dataset.rowExpand;fieldListOpen.has(k)?fieldListOpen.delete(k):fieldListOpen.add(k);rerender();app.querySelector(`[data-row-expand="${CSS.escape(k)}"]`)?.focus({preventScroll:true})};
        body.addEventListener('click',ev=>{if(!ev.target.closest('button'))toggle()});
        body.addEventListener('keydown',ev=>{if(ev.target===body&&(ev.key==='Enter'||ev.key===' ')){ev.preventDefault();toggle()}});
    });
    app.querySelectorAll('[data-row-done]').forEach(b=>b.addEventListener('click',async()=>{
        const item=items.find(x=>String(x.id)===b.dataset.rowDone);b.disabled=true;
        try{await toggleDone(b.dataset.rowDone,{quiet:true});if(item&&!item.done)showUndo(item.title,()=>toggleDone(item.id,{quiet:true}))}finally{if(b.isConnected)b.disabled=false}
    }));
    app.querySelectorAll('[data-row-copy]').forEach(b=>b.addEventListener('click',async()=>{const r=rows.find(r=>'note:'+r.id===b.dataset.rowCopy);if(!r)return;try{await navigator.clipboard.writeText(r.title);b.textContent='已複製'}catch{b.textContent='請長按原文複製'}}));
    app.querySelectorAll('[data-note-organize]').forEach(b=>b.addEventListener('click',()=>organizeInboxNote(b.dataset.noteOrganize)));
    app.querySelectorAll('[data-note-done]').forEach(b=>b.addEventListener('click',async()=>{
        const note=inboxNotes.find(n=>String(n.id)===b.dataset.noteDone);b.disabled=true;
        try{await toggleCaptureNote(b.dataset.noteDone);if(note&&!note.done)showUndo(note.text,()=>toggleCaptureNote(note.id).catch(error=>toast(error.message||'復原失敗')))}catch(error){toast(error.message||'更新失敗')}finally{if(b.isConnected)b.disabled=false}
    }));
}


function renderProjects() {

    const active =
        projects.filter(
            x =>
                !x.archived
        );


    const archived =
        projects.filter(
            x =>
                x.archived
        );


    app.innerHTML = `

        <div class="project-toolbar">

            <div>

                <strong>
                    案場管理
                </strong>

                <div class="muted">
                    建立一次，之後所有工作都從下拉選單選擇
                </div>

            </div>


            <button
                class="btn primary"
                onclick="openProjectModal()"
            >
                ＋ 新增案場
            </button>

        </div>


        <div class="grid project-grid">

            ${
                active.length
                ?
                active
                    .map(projectCard)
                    .join("")
                :
                `
                <div class="card empty">
                    目前還沒有案場<br>
                    請按「新增案場」建立第一個案場
                </div>
                `
            }

        </div>


        ${
            archived.length
            ?
            `

            <div
                class="card"
                style="margin-top:20px"
            >

                <h3>
                    📦 已封存案場
                </h3>

                <div class="grid project-grid">

                    ${
                        archived
                            .map(projectCard)
                            .join("")
                    }

                </div>

            </div>

            `
            :
            ""
        }

    `;

}


/* =========================================================
案場卡片
========================================================= */

function projectCard(project) { return projectSummaryCard(project,items,isoToday); }

app.addEventListener('click', event => {
    const button=event.target.closest('[data-project-open],[data-project-edit],[data-project-archive],[data-project-delete]');
    if (!button) return;
    if (button.dataset.projectOpen) viewProject(button.dataset.projectOpen);
    else if (button.dataset.projectEdit) editProject(button.dataset.projectEdit);
    else if (button.dataset.projectArchive) toggleArchive(button.dataset.projectArchive);
    else if (button.dataset.projectDelete) deleteProject(button.dataset.projectDelete);
});


function viewProject(id) {

    const project =
        getProject(id);


    if (!project)
        return;


    const projectItems =
        items.filter(
            x =>
                String(x.projectId) ===
                String(id)
        );


    /*
     * 案場內的工作分成兩區：
     *
     * 1. 進行中：done !== true
     * 2. 已結束：done === true
     *
     * 不修改 Firestore 原本的資料結構，
     * 只改變這個案場頁面的顯示方式。
     */

    const activeItems =
        [...projectItems]
            .filter(
                item =>
                    item.done !== true
            )
            .sort(
                (a, b) =>
                    `${a.date || ""} ${a.time || ""}`
                    .localeCompare(
                        `${b.date || ""} ${b.time || ""}`
                    )
            );


    const completedItems =
        [...projectItems]
            .filter(
                item =>
                    item.done === true
            )
            .sort(
                (a, b) =>
                    `${b.date || ""} ${b.time || ""}`
                    .localeCompare(
                        `${a.date || ""} ${a.time || ""}`
                    )
            );


    const activeHTML =
        activeItems.length
        ?
        activeItems
            .map(itemRow)
            .join("")
        :
        `
        <div class="empty">
            目前沒有進行中的工作
        </div>
        `;


    const completedHTML =
        completedItems.length
        ?
        `
        <details
            style="
                margin-top:16px;
                border:1px solid #e5e7eb;
                border-radius:14px;
                background:#fafafa;
                overflow:hidden;
            "
        >

            <summary
                style="
                    cursor:pointer;
                    padding:16px 18px;
                    font-weight:700;
                    color:#374151;
                    list-style-position:inside;
                    user-select:none;
                "
            >
                ✅ 已結束
                <span
                    style="
                        display:inline-flex;
                        align-items:center;
                        justify-content:center;
                        min-width:28px;
                        height:24px;
                        padding:0 8px;
                        margin-left:8px;
                        border-radius:12px;
                        background:#e5e7eb;
                        font-size:13px;
                        font-weight:600;
                    "
                >
                    ${completedItems.length}
                </span>
            </summary>

            <div
                class="list"
                style="
                    padding:0 10px 10px;
                    border-top:1px solid #e5e7eb;
                "
            >
                ${completedItems.map(itemRow).join("")}
            </div>

        </details>
        `
        :
        "";


    app.innerHTML = `

        <div class="project-toolbar">

            <div>

                <div class="project-code">
                    ${esc(project.code)}
                </div>

                <h2 style="margin:0">
                    ${esc(project.name)}
                </h2>

                <div class="muted">
                    ${esc(project.address || "")}
                </div>

            </div>


            <div>

                <button
                    class="btn"
                    onclick="renderProjects()"
                >
                    ← 返回案場
                </button>


                <button
                    class="btn primary"
                    onclick="openItemModal(null, '${project.id}')"
                >
                    ＋ 新增工作
                </button>

            </div>

        </div>


        <div class="card">

            <h3>
                這個案場的工作
            </h3>


            <div
                style="
                    margin-top:16px;
                    margin-bottom:8px;
                    font-size:15px;
                    font-weight:700;
                    color:#374151;
                "
            >
                📋 進行中
                <span
                    style="
                        margin-left:6px;
                        color:#6b7280;
                        font-size:13px;
                        font-weight:500;
                    "
                >
                    ${activeItems.length} 項
                </span>
            </div>


            <div class="list">
                ${activeHTML}
            </div>


            ${completedHTML}

        </div>

    `;

}


/* =========================================================
自動案場編號
========================================================= */

function getNextProjectCode() {

    let max = 0;


    projects.forEach(
        function (project) {

            const number =
                parseInt(
                    String(project.code || "")
                        .replace(
                            "A",
                            ""
                        ),
                    10
                );


            if (
                !isNaN(number) &&
                number > max
            ) {

                max =
                    number;

            }

        }
    );


    return (
        "A" +
        String(max + 1)
            .padStart(3, "0")
    );

}


/* =========================================================
案場新增 / 編輯
========================================================= */

function openProjectModal(id = null) {

    editingProjectId =
        id;


    const modal =
        document.querySelector(
            "#projectModal"
        );


    const title =
        document.querySelector(
            "#projectModalTitle"
        );


    if (!modal)
        return;


    if (id !== null) {

        const project =
            getProject(id);


        if (!project)
            return;


        if (title) {

            title.textContent =
                "編輯案場";

        }


        document.querySelector(
            "#projectName"
        ).value =
            project.name || "";


        document.querySelector(
            "#projectAddress"
        ).value =
            project.address || "";


        document.querySelector(
            "#projectContact"
        ).value =
            project.contact || "";


        document.querySelector(
            "#projectPhone"
        ).value =
            project.phone || "";


        document.querySelector(
            "#projectNote"
        ).value =
            project.note || "";

    }

    else {

        if (title) {

            title.textContent =
                "新增案場";

        }


        const form =
            document.querySelector(
                "#projectForm"
            );


        if (form) {

            form.reset();

        }

    }


    modal.classList.remove(
        "hidden"
    );

}


function closeProjectModal() {

    const modal =
        document.querySelector(
            "#projectModal"
        );


    if (modal) {

        modal.classList.add(
            "hidden"
        );

    }


    editingProjectId =
        null;

}


function editProject(id) {

    openProjectModal(id);

}


/* =========================================================
新增 / 編輯工作
========================================================= */

function openItemModal(
    id = null,
    defaultProjectId = null,
    defaultTitle = ""
) {

    editingItemId =
        id;

    // 小清單編輯器：等表單其他欄位填好後再載入
    queueMicrotask(()=>loadChecklistEditor(id));


    const modal =
        document.querySelector(
            "#itemModal"
        );


    const title =
        document.querySelector(
            "#itemModalTitle"
        );


    const saveButton =
        document.querySelector(
            "#saveItemBtn"
        );


    if (!modal)
        return;


    if (id !== null) {

        const item =
            items.find(
                x =>
                    String(x.id) ===
                    String(id)
            );


        if (!item)
            return;


        populateProjectSelect(
            item.projectId
        );


        if (title) {

            title.textContent =
                "編輯資料";

        }


        if (saveButton) {

            saveButton.textContent =
                "儲存修改";

        }


        document.querySelector(
            "#itemType"
        ).value =
            item.type || "";


        document.querySelector(
            "#itemProject"
        ).value =
            item.projectId || "";


        document.querySelector(
            "#itemDate"
        ).value =
            item.date || "";


        document.querySelector(
            "#itemTime"
        ).value =
            item.time || "";


        document.querySelector(
            "#itemTitle"
        ).value =
            item.title || "";


        document.querySelector(
            "#itemNote"
        ).value =
            item.note || "";


        document.querySelector(
            "#itemReminder"
        ).value =
            item.reminder || "none";


        const oneHour =
            document.querySelector(
                "#itemOneHourReminder"
            );


        if (oneHour) {

            oneHour.checked =
                item.reminderOneHour === true;

        }

        document.querySelector("#itemAtTimeReminder").checked = item.reminderAtTime === true || (item.reminderAtTime === undefined && validReminderTime(item.time));

    }

    else {

        if (title) {

            title.textContent =
                "新增資料";

        }


        if (saveButton) {

            saveButton.textContent =
                "儲存";

        }


        const form =
            document.querySelector(
                "#itemForm"
            );


        if (form) {

            form.reset();

        }


        populateProjectSelect(
            defaultProjectId
        );


        document.querySelector(
            "#itemDate"
        ).value =
            isoToday;


        const titleInput =
            document.querySelector(
                "#itemTitle"
            );

        if (titleInput && defaultTitle) {
            titleInput.value = defaultTitle;
        }


        const oneHour =
            document.querySelector(
                "#itemOneHourReminder"
            );


        if (oneHour) {

            oneHour.checked =
                false;

        }

    }


    modal.classList.remove(
        "hidden"
    );

}


/* =========================================================
案場下拉選單
========================================================= */

function populateProjectSelect(
    selectedId = null
) {

    const select =
        document.querySelector(
            "#itemProject"
        );


    const hint =
        document.querySelector(
            "#projectHint"
        );


    if (!select)
        return;


    const activeProjects =
        projects.filter(
            x =>
                !x.archived
        );


    if (
        activeProjects.length ===
        0
    ) {

        select.innerHTML = `

            <option value="">
                尚未建立案場
            </option>

        `;


        if (hint) {

            hint.textContent =
                "請先到「案場」建立案場";

        }


        return;

    }


    if (hint) {

        hint.textContent =
            "請從案場清單選擇，不需要手動輸入";

    }


    select.innerHTML = `

        <option value="">
            請選擇案場
        </option>

        ${
            activeProjects
                .map(
                    p => `

                    <option
                        value="${esc(p.id)}"
                        ${
                            String(selectedId) ===
                            String(p.id)
                            ?
                            "selected"
                            :
                            ""
                        }
                    >

                        ${esc(p.code)}
                        ｜${esc(p.name)}

                    </option>

                    `
                )
                .join("")
        }

    `;

}


/* =========================================================
關閉工作
========================================================= */

function closeItemModal() {

    const modal =
        document.querySelector(
            "#itemModal"
        );


    if (modal) {

        modal.classList.add(
            "hidden"
        );

    }


    editingItemId =
        null;

    pendingInboxNoteId = null;

}


function editItem(id) {

    openItemModal(id);

}


/* =========================================================
刪除工作
========================================================= */

async function deleteItem(id) {

    const item =
        items.find(
            x =>
                String(x.id) ===
                String(id)
        );


    if (!item)
        return;


    if (
        !confirm(
            `確定刪除「${item.title}」嗎？`
        )
    ) {
        return;
    }


    try {

        await quickWrite(deleteDoc(
            doc(
                db,
                "users",
                currentUser.uid,
                "items",
                String(id)
            )
        ));


        clearReminderHistoryForItem(id);


        reminderPopupQueue =
            reminderPopupQueue.filter(
                row =>
                    String(row.item.id) !==
                    String(id)
            );


        if (
            reminderPopupCurrentRow &&
            String(
                reminderPopupCurrentRow.item.id
            ) === String(id)
        ) {

            closeReminderPopup();

        }


        toast(
            "資料已刪除"
        );

    }

    catch (error) {

        console.error(error);

        toast(
            "刪除失敗"
        );

    }

}


/* =========================================================
完成 / 恢復
========================================================= */

async function toggleDone(id, options = {}) {

    const item =
        items.find(
            x =>
                String(x.id) ===
                String(id)
        );


    if (!item)
        return;


    try {

        await quickWrite(updateDoc(
            doc(
                db,
                "users",
                currentUser.uid,
                "items",
                String(id)
            ),
            {
                done:
                    !item.done
            }
        ));


        // 工務列表自己顯示「復原」列，不再重複跳提示。
        if (!options.quiet)
            toast(
                item.done
                ?
                "已恢復"
                :
                "已完成"
            );

    }

    catch (error) {

        console.error(error);

        toast(
            "更新失敗"
        );

    }

}


/* =========================================================
刪除案場
========================================================= */

async function deleteProject(id) {

    const project =
        getProject(id);


    if (!project)
        return;


    const count =
        items.filter(
            x =>
                String(x.projectId) ===
                String(id)
        ).length;


    if (count > 0) {

        alert(
            `這個案場目前還有 ${count} 筆工作資料。\n\n請先保留案場或封存，不建議直接刪除。`
        );

        return;

    }


    if (
        !confirm(
            `確定刪除「${project.name}」嗎？`
        )
    ) {
        return;
    }


    try {

        await deleteDoc(
            doc(
                db,
                "users",
                currentUser.uid,
                "projects",
                String(id)
            )
        );


        toast(
            "案場已刪除"
        );

    }

    catch (error) {

        console.error(error);

        toast(
            "刪除失敗"
        );

    }

}


/* =========================================================
封存 / 恢復案場
========================================================= */

async function toggleArchive(id) {

    const project =
        getProject(id);


    if (!project)
        return;


    try {

        await updateDoc(
            doc(
                db,
                "users",
                currentUser.uid,
                "projects",
                String(id)
            ),
            {
                archived:
                    !project.archived
            }
        );


        toast(
            project.archived
            ?
            "案場已恢復"
            :
            "案場已封存"
        );

    }

    catch (error) {

        console.error(error);

        toast(
            "更新失敗"
        );

    }

}


/* =========================================================
分享
========================================================= */

async function shareItem(id) {

    const item =
        items.find(
            x =>
                String(x.id) ===
                String(id)
        );


    if (!item)
        return;


    const project =
        getProject(
            item.projectId
        );


    const text =
        `【${project?.code || ""}｜${project?.name || ""}】

📌 ${item.type}

日期：${formatDate(item.date)}${item.time ? " " + item.time : ""}

內容：${item.title}

${item.note ? "備註：" + item.note : ""}`;


    if (
        navigator.share
    ) {

        try {

            await navigator.share({

                title:
                    `${project?.name || ""}｜${item.type}`,

                text:
                    text

            });

        }

        catch (error) {

            console.log(
                "取消分享"
            );

        }

        return;

    }


    if (
        navigator.clipboard
    ) {

        try {

            await navigator.clipboard.writeText(
                text
            );


            toast(
                "已複製分享內容，可貼到 LINE"
            );

        }

        catch (error) {

            console.error(error);

            prompt(
                "請複製以下內容",
                text
            );

        }

        return;

    }


    prompt(
        "請複製以下內容",
        text
    );

}


/* =========================================================
行事曆
========================================================= */

function changeCalendarMonth(offset) {

    calendarDate =
        new Date(
            calendarDate.getFullYear(),
            calendarDate.getMonth() + offset,
            1
        );


    renderCalendar(
        filteredItems()
    );

}


function goCalendarToday() {

    calendarDate =
        new Date();

    calendarDate.setDate(1);

    selectedCalendarDay = isoToday;
    renderCalendar(filteredItems());

}


/* =========================================================
行事曆
========================================================= */

function renderCalendar(data) {

    const year =
        calendarDate.getFullYear();

    const month =
        calendarDate.getMonth();


    const monthTitle =
        `${year} 年 ${month + 1} 月`;

    const monthPrefix = `${year}-${String(month + 1).padStart(2, "0")}`;
    if (!selectedCalendarDay.startsWith(monthPrefix + "-")) {
        selectedCalendarDay = isoToday.startsWith(monthPrefix + "-") ? isoToday : `${monthPrefix}-01`;
    }
    const dayItems = data.filter(item => item.date === selectedCalendarDay)
        .sort((a,b) => (a.time || "").localeCompare(b.time || ""));
    const selected = new Date(`${selectedCalendarDay}T12:00:00`);
    const agendaRows = dayItems.map(item => `
        <button type="button" class="calendar-agenda-item ${item.done ? 'is-done' : ''}" data-calendar-edit="${esc(item.id)}">
            <time>${esc(item.time || "全天")}</time>
            <span><strong>${esc(item.title)}</strong><small>${esc(getProject(item.projectId)?.name || "未指定案場")} · ${esc(item.type)}${item.done ? ' · 已完成' : ''}</small></span>
            <span aria-hidden="true">↗</span>
        </button>`).join("");



    const firstDay =
        new Date(
            year,
            month,
            1
        ).getDay();


    const daysInMonth =
        new Date(
            year,
            month + 1,
            0
        ).getDate();


    const previousMonthDays =
        new Date(
            year,
            month,
            0
        ).getDate();


    let calendarHTML =
        "";


    const weekdays = [

        "日",
        "一",
        "二",
        "三",
        "四",
        "五",
        "六"

    ];


    weekdays.forEach(
        day => {

            calendarHTML += `

                <div class="weekday">
                    ${day}
                </div>

            `;

        }
    );


    for (
        let i = firstDay - 1;
        i >= 0;
        i--
    ) {

        const day =
            previousMonthDays - i;


        calendarHTML += `

            <div class="day other-month">

                <div
                    class="day-num"
                    style="
                        display:flex;
                        align-items:center;
                        justify-content:space-between;
                        gap:8px;
                    "
                >

                    <span class="day-number">
                        ${day}
                    </span>

                </div>

            </div>

        `;

    }


    for (
        let day = 1;
        day <= daysInMonth;
        day++
    ) {

        const date =
            `${year}-${String(month + 1).padStart(2, "0")}-${String(day).padStart(2, "0")}`;


        const events =
            data.filter(
                item =>
                    item.date === date
            );


        const isToday =
            date === isoToday;


        const eventCountHTML =
            events.length > 0
            ?
            `
            <span
                class="day-count"
                style="
                    display:inline-flex;
                    align-items:center;
                    justify-content:center;
                    min-width:20px;
                    height:20px;
                    padding:0 5px;
                    margin-left:auto;
                    border-radius:10px;
                    font-size:12px;
                    line-height:20px;
                    flex-shrink:0;
                "
            >
                ${events.length}
            </span>
            `
            :
            "";


        calendarHTML += `

            <div
                class="
                    day
                    ${isToday ? "today" : ""}
                    ${date === selectedCalendarDay ? "is-selected" : ""}
                "
            >

                <div
                    class="day-num"
                    style="
                        display:flex;
                        align-items:center;
                        width:100%;
                        min-height:24px;
                        gap:8px;
                        box-sizing:border-box;
                    "
                >

                    <span
                        class="day-number"
                        style="
                            display:inline-block;
                            flex:0 0 auto;
                            line-height:24px;
                            white-space:nowrap;
                        "
                    >
                        ${day}
                    </span>

                    ${eventCountHTML}

                </div>


                <button type="button" class="calendar-date-button" data-calendar-date="${date}"
                    aria-label="${month + 1}月${day}日，${events.length}件工作" aria-pressed="${date === selectedCalendarDay}"
                    ${isToday ? 'aria-current="date"' : ''}>
                    <span>${day}</span><small>${events.length ? `${events.length} 件` : '　'}</small>
                </button>
                <div class="day-events">

                    ${
                        events
                            .map(
                                item => {

                                    return `

                                        <div
                                            class="
                                                event
                                                ${typeClass(item.type)}
                                            "
                                            onclick="editItem('${item.id}')"
                                            title="${esc(item.title)}"
                                        >

                                            ${
                                                item.time
                                                ?
                                                `<span>${esc(item.time)}</span>`
                                                :
                                                ""
                                            }

                                            <strong>
                                                ${esc(item.title)}
                                            </strong>

                                        </div>

                                    `;

                                }
                            )
                            .join("")
                    }

                </div>

            </div>

        `;

    }


    const totalCells =
        firstDay +
        daysInMonth;


    const remainingCells =
        Math.ceil(
            totalCells / 7
        ) * 7 -
        totalCells;


    for (
        let day = 1;
        day <= remainingCells;
        day++
    ) {

        calendarHTML += `

            <div class="day other-month">

                <div
                    class="day-num"
                    style="
                        display:flex;
                        align-items:center;
                    "
                >

                    <span class="day-number">
                        ${day}
                    </span>

                </div>

            </div>

        `;

    }


    const currentMonth =
        new Date();


    const isCurrentMonth =
        currentMonth.getFullYear() === year &&
        currentMonth.getMonth() === month;


    app.innerHTML = `

        <div class="calendar-page">

            <div class="calendar-toolbar">

                <div class="calendar-title">

                    <button
                        class="calendar-nav-btn"
                        onclick="changeCalendarMonth(-1)"
                        aria-label="上一個月"
                    >
                        ‹
                    </button>


                    <div>

                        <h2>
                            ${monthTitle}
                        </h2>


                        <div class="muted">

                            ${
                                isCurrentMonth
                                ?
                                "目前月份"
                                :
                                "月份行事曆"
                            }

                        </div>

                    </div>


                    <button
                        class="calendar-nav-btn"
                        onclick="changeCalendarMonth(1)"
                        aria-label="下一個月"
                    >
                        ›
                    </button>

                </div>


                <div class="calendar-actions">
                <button
                    type="button"
                    class="
                        btn
                        calendar-today-btn
                    "
                    onclick="goCalendarToday()"
                >

                    今天

                </button>
                <button type="button" class="btn calendar-note-btn" onclick="openInboxModal()">＋ 記一下</button>
                </div>
            </div>


            <div class="calendar-card">

                <div class="calendar">

                    ${calendarHTML}

                </div>

            </div>


            <section class="calendar-agenda" aria-label="當日工作">
                <header><div><h3>${month + 1} 月 ${selected.getDate()} 日 <small>週${"日一二三四五六"[selected.getDay()]}</small></h3><span>${dayItems.length} 件工作</span></div><button type="button" class="btn" data-calendar-add>＋ 工作</button></header>
                ${agendaRows || '<p class="calendar-agenda-empty">這天尚未安排工作</p>'}
            </section>
            <div class="calendar-hint">

                <span>
                    點擊工作可以直接編輯
                </span>

                <span>
                    本月 ${data.filter(item => item.date?.startsWith(monthPrefix + "-")).length} 筆工作
                </span>

            </div>

        </div>

    `;

    app.querySelector('.calendar-page').addEventListener('click', event => {
        const dateButton = event.target.closest('[data-calendar-date]');
        const editButton = event.target.closest('[data-calendar-edit]');
        if (dateButton) {
            selectedCalendarDay = dateButton.dataset.calendarDate;
            renderCalendar(filteredItems());
            app.querySelector(`[data-calendar-date="${selectedCalendarDay}"]`)?.focus({preventScroll:true});
        }
        if (editButton) editItem(editButton.dataset.calendarEdit);
        if (event.target.closest('[data-calendar-add]')) {
            openItemModal();
            document.getElementById('itemDate').value = selectedCalendarDay;
        }
    });
}


/* =========================================================
提醒：
取得實際提醒時間
========================================================= */

function getReminderTimes(item) {
    return reminderMoments(item).map(row => ({stage:row.stage === "before-hour" ? 2 : row.stage === "at-time" ? 3 : 1, date:row.minute.slice(0,10), time:row.minute.slice(11), label:row.label}));
}

/* =========================================================
扣除一小時
========================================================= */

function subtractOneHour(
    isoDate,
    time
) {

    const safeTime =
        time || "09:00";


    const parts =
        safeTime
            .split(":")
            .map(Number);


    let hour =
        Number.isFinite(parts[0])
        ?
        parts[0]
        :
        9;


    let minute =
        Number.isFinite(parts[1])
        ?
        parts[1]
        :
        0;


    let date =
        isoDate;


    minute -= 60;


    if (minute < 0) {

        minute += 60;

        hour -= 1;

    }


    if (hour < 0) {

        hour += 24;

        date =
            addDaysFromISO(
                isoDate,
                -1
            );

    }


    return {

        date,

        time:
            `${String(hour).padStart(2, "0")}:${String(minute).padStart(2, "0")}`

    };

}


/* =========================================================
建立提醒資料
========================================================= */

function buildReminderRows() {

    const rows = [];


    items.forEach(
        item => {

            if (
                item.done ||
                !item.date
            ) {
                return;
            }


            const project =
                getProject(
                    item.projectId
                );


            const reminderTimes =
                getReminderTimes(
                    item
                );


            reminderTimes.forEach(
                reminder => {

                    rows.push({

                        item,

                        project,

                        ...reminder

                    });

                }
            );

        }
    );


    rows.sort(
        (a, b) => {

            const aKey =
                `${a.date} ${a.time}`;

            const bKey =
                `${b.date} ${b.time}`;

            return aKey.localeCompare(
                bKey
            );

        }
    );


    return rows;

}


/* =========================================================
提醒中心
========================================================= */

function renderReminders() {

    const rows =
        buildReminderRows();


    const todayRows =
        rows.filter(
            row =>
                row.date ===
                isoToday
        );


    const futureRows =
        rows.filter(
            row =>
                row.date >
                isoToday
        );


    const overdueRows =
        rows.filter(
            row =>
                row.date <
                isoToday
        );


    app.innerHTML = `

        <div class="project-toolbar">

            <div>

                <strong>
                    🔔 提醒中心
                </strong>

                <div class="muted">
                    集中查看目前需要注意的工作提醒
                </div>

            </div>

        </div>


        ${
            todayRows.length
            ?
            `

            <div class="card">

                <h3>
                    🔴 今天提醒
                </h3>

                <div class="list">

                    ${
                        todayRows
                            .map(
                                reminderRow
                            )
                            .join("")
                    }

                </div>

            </div>

            `
            :
            `
            <div class="card">

                <h3>
                    今天提醒
                </h3>

                <div class="empty">
                    今天目前沒有提醒
                </div>

            </div>
            `
        }


        <div
            class="card"
            style="margin-top:16px"
        >

            <h3>
                📅 即將提醒
            </h3>

            <div class="list">

                ${
                    futureRows.length
                    ?
                    futureRows
                        .slice(0, 30)
                        .map(
                            reminderRow
                        )
                        .join("")
                    :
                    `
                    <div class="empty">
                        目前沒有即將到期的提醒
                    </div>
                    `
                }

            </div>

        </div>


        ${
            overdueRows.length
            ?
            `

            <div
                class="card"
                style="margin-top:16px"
            >

                <h3>
                    ⚠️ 已經過提醒時間
                </h3>

                <div class="list">

                    ${
                        overdueRows
                            .slice(-20)
                            .map(
                                reminderRow
                            )
                            .join("")
                    }

                </div>

            </div>

            `
            :
            ""
        }

    `;

}


/* =========================================================
提醒資料列
========================================================= */

function reminderRow(row) {

    const item =
        row.item;


    const project =
        row.project;


    if (!project)
        return "";


    const isToday =
        row.date ===
        isoToday;


    const dateText =
        isToday
        ?
        "今天"
        :
        formatDate(
            row.date
        );


    return `

        <div class="list-row">

            <div class="list-main">

                <strong>

                    ${
                        row.stage === 2
                        ?
                        "⏰ "
                        :
                        "🔔 "
                    }

                    ${esc(item.title)}

                </strong>

                <span>

                    ${esc(project.code)}
                    ｜${esc(project.name)}

                    ・

                    ${dateText}

                    ${esc(row.time)}

                    ・

                    ${esc(row.label)}

                </span>

            </div>


            <div class="row-actions">

                <span
                    class="
                        tag
                        ${row.stage === 2
                            ? "orange"
                            : "blue"}
                    "
                >
                    ${esc(row.label)}
                </span>


                <button
                    class="mini-btn"
                    onclick="editItem('${item.id}')"
                >
                    ✏️ 查看
                </button>

            </div>

        </div>

    `;

}


/* =========================================================
讀取「已確認提醒」
========================================================= */

function getAcknowledgedReminderKeys() {

    try {

        const raw =
            localStorage.getItem(
                REMINDER_STORAGE_KEY
            );


        if (!raw)
            return {};


        const parsed =
            JSON.parse(raw);


        if (
            parsed &&
            typeof parsed === "object"
        ) {

            return parsed;

        }

    }

    catch (error) {

        console.error(
            "提醒確認紀錄讀取失敗:",
            error
        );

    }


    return {};

}


/* =========================================================
記錄提醒「我知道了」
========================================================= */

function acknowledgeReminder(key) {

    const acknowledged =
        getAcknowledgedReminderKeys();


    acknowledged[key] =
        Date.now();


    /*
     * 清理超過 30 天的紀錄。
     */

    const limit =
        Date.now() -
        (
            30 *
            24 *
            60 *
            60 *
            1000
        );


    Object.keys(acknowledged)
        .forEach(
            oldKey => {

                if (
                    acknowledged[oldKey] <
                    limit
                ) {

                    delete acknowledged[oldKey];

                }

            }
        );


    try {

        localStorage.setItem(
            REMINDER_STORAGE_KEY,
            JSON.stringify(
                acknowledged
            )
        );


        console.log(
            "YAO：提醒已確認",
            key
        );

    }

    catch (error) {

        console.error(
            "提醒確認紀錄儲存失敗:",
            error
        );

    }

}


/* =========================================================
提醒唯一 ID
========================================================= */

function getReminderKey(row) {

    return [

        currentUser?.uid ||
            "guest",

        row.item.id,

        row.stage,

        row.date,

        row.time

    ].join("|");

}


/* =========================================================
判斷提醒是否到時間
========================================================= */

function isReminderDue(row) {

    const now =
        new Date();


    const currentDate =
        getTodayISO();


    /*
     * 只處理今天的提醒。
     */

    if (
        row.date !==
        currentDate
    ) {

        return false;

    }


    const timeParts =
        String(
            row.time || "09:00"
        )
            .split(":")
            .map(Number);


    const reminderHour =
        Number.isFinite(
            timeParts[0]
        )
        ?
        timeParts[0]
        :
        9;


    const reminderMinute =
        Number.isFinite(
            timeParts[1]
        )
        ?
        timeParts[1]
        :
        0;


    const reminderTime =
        new Date();


    reminderTime.setHours(
        reminderHour,
        reminderMinute,
        0,
        0
    );


    /*
     * 到時間後就算到期。
     */

    return now >= reminderTime;

}


/* =========================================================
檢查目前提醒
========================================================= */

function checkDueReminders() {

    if (!currentUser) {

        console.log(
            "YAO 提醒檢查：尚未登入"
        );

        return;

    }


    if (!dataReady) {

        console.log(
            "YAO 提醒檢查：Firebase 資料尚未完成"
        );

        return;

    }


    isoToday =
        getTodayISO();


    const rows =
        buildReminderRows();


    const acknowledged =
        getAcknowledgedReminderKeys();


    const dueRows =
        rows.filter(
            row => {

                const key =
                    getReminderKey(
                        row
                    );


                /*
                 * 已確認就不再提醒。
                 */

                if (
                    acknowledged[key]
                ) {

                    return false;

                }


                return isReminderDue(
                    row
                );

            }
        );


    console.log(
        "YAO 提醒檢查：",
        {
            now:
                new Date().toLocaleString(),

            today:
                isoToday,

            totalReminderRows:
                rows.length,

            dueRows:
                dueRows.length,

            queue:
                reminderPopupQueue.length

        }
    );


    if (
        dueRows.length === 0
    ) {

        return;

    }


    dueRows.forEach(
        row => {

            const key =
                getReminderKey(
                    row
                );


            /*
             * Queue 裡已經有了就不加入。
             */

            const alreadyQueued =
                reminderPopupQueue.some(
                    queued =>
                        getReminderKey(
                            queued
                        ) === key
                );


            if (
                alreadyQueued
            ) {

                return;

            }


            /*
             * 現在正在顯示這筆，
             * 也不加入。
             */

            if (
                reminderPopupShowing &&
                reminderPopupCurrentRow
            ) {

                if (
                    getReminderKey(
                        reminderPopupCurrentRow
                    ) === key
                ) {

                    return;

                }

            }


            reminderPopupQueue.push(
                row
            );

        }
    );


    showNextReminderPopup();

}


/* =========================================================
啟動提醒檢查器
========================================================= */

function startReminderChecker() {

    stopReminderChecker();


    /*
     * 登入後稍微等待 Firebase 資料。
     */

    reminderInitialCheckTimer =
        setTimeout(
            () => {

                checkDueReminders();

            },
            1000
        );


    /*
     * 每 30 秒檢查。
     */

    reminderCheckTimer =
        setInterval(
            () => {

                isoToday =
                    getTodayISO();

                checkDueReminders();

            },
            30000
        );


    console.log(
        "YAO：提醒檢查器已啟動"
    );

}


/* =========================================================
停止提醒檢查器
========================================================= */

function stopReminderChecker() {

    if (
        reminderInitialCheckTimer
    ) {

        clearTimeout(
            reminderInitialCheckTimer
        );

        reminderInitialCheckTimer =
            null;

    }


    if (
        reminderCheckTimer
    ) {

        clearInterval(
            reminderCheckTimer
        );

        reminderCheckTimer =
            null;

    }


    console.log(
        "YAO：提醒檢查器已停止"
    );

}


/* =========================================================
網頁重新取得焦點
========================================================= */

window.addEventListener(
    "focus",
    function () {

        if (
            currentUser &&
            dataReady
        ) {

            console.log(
                "YAO：網頁重新取得焦點，重新檢查提醒"
            );

            checkDueReminders();

        }

    }
);


/* =========================================================
網頁從背景回來
========================================================= */

document.addEventListener(
    "visibilitychange",
    function () {

        if (
            document.visibilityState ===
            "visible"
        ) {

            if (
                currentUser &&
                dataReady
            ) {

                console.log(
                    "YAO：網頁重新顯示，重新檢查提醒"
                );

                isoToday =
                    getTodayISO();

                checkDueReminders();

            }

        }

    }
);


/* =========================================================
自動建立提醒中心
========================================================= */

function ensureReminderNav() {

    const nav =
        document.querySelector(
            "#nav"
        );


    if (!nav)
        return;


    let button =
        nav.querySelector(
            '.nav-item[data-page="reminders"]'
        );


    if (button)
        return;


    button =
        document.createElement(
            "button"
        );


    button.className =
        "nav-item";


    button.dataset.page =
        "reminders";


    button.type =
        "button";


    button.innerHTML = `

        <span>
            🔔
        </span>

        <span>
            提醒中心
        </span>

    `;


    nav.appendChild(
        button
    );


    console.log(
        "YAO：提醒中心按鈕已建立"
    );

}


/* =========================================================
建立 / 修復提醒 Popup
========================================================= */

/*
 * 這裡是本次最重要的修正。
 *
 * 舊版：
 *
 * if (#reminderPopup 存在)
 *     return;
 *
 * 這會造成：
 *
 * HTML 有半套 Popup
 * ↓
 * ensureReminderUI() 直接 return
 * ↓
 * showReminderPopup() 找不到部分元素
 * ↓
 * 「提醒視窗建立失敗」
 *
 *
 * 新版：
 *
 * 不管 HTML 原本有沒有 Popup，
 * 都會確認所有必要元素。
 *
 * 不完整就直接重建。
 */

function ensureReminderUI() {

    const requiredIds = [

        "reminderPopup",
        "reminderPopupTitle",
        "reminderPopupStage",
        "reminderPopupProject",
        "reminderPopupContent",
        "reminderPopupTime",
        "reminderPopupNote",
        "reminderPopupClose"

    ];


    let popup =
        document.querySelector(
            "#reminderPopup"
        );


    let uiIsComplete =
        true;


    requiredIds.forEach(
        id => {

            if (
                !document.getElementById(id)
            ) {

                uiIsComplete =
                    false;

            }

        }
    );


    /*
     * 如果存在但不完整，
     * 直接移除。
     */

    if (
        popup &&
        !uiIsComplete
    ) {

        console.warn(
            "YAO：發現不完整提醒 Popup，正在自動修復。"
        );


        popup.remove();

        popup = null;

    }


    /*
     * CSS 如果不存在就建立。
     */

    ensureReminderStyles();


    /*
     * 如果完整存在，
     * 重新綁定按鈕事件即可。
     */

    if (popup) {

        bindReminderPopupEvents();

        return popup;

    }


    /*
     * 建立新的 Popup。
     */

    popup =
        document.createElement(
            "div"
        );


    popup.id =
        "reminderPopup";


    popup.className =
        "hidden";


    popup.innerHTML = `

        <div
            class="yao-reminder-box"
            role="dialog"
            aria-modal="true"
            aria-labelledby="reminderPopupTitle"
        >

            <div
                class="yao-reminder-top"
            >

                <h2
                    id="reminderPopupTitle"
                    class="yao-reminder-title"
                >
                    🔔 工作提醒
                </h2>


                <div
                    id="reminderPopupStage"
                    class="yao-reminder-stage"
                >
                    工作提醒
                </div>

            </div>


            <div
                class="yao-reminder-body"
            >

                <div
                    id="reminderPopupProject"
                    class="yao-reminder-project"
                >
                    案場
                </div>


                <div
                    id="reminderPopupContent"
                    class="yao-reminder-content"
                >
                    工作內容
                </div>


                <div
                    id="reminderPopupTime"
                    class="yao-reminder-time"
                >
                    工作時間
                </div>


                <div
                    id="reminderPopupNote"
                    class="yao-reminder-note"
                >
                    備註
                </div>


                <div
                    class="yao-reminder-actions"
                >

                    <button
                        id="reminderPopupClose"
                        type="button"
                    >
                        我知道了
                    </button>

                </div>

            </div>

        </div>

    `;


    document.body.appendChild(
        popup
    );


    bindReminderPopupEvents();


    console.log(
        "YAO：提醒 Popup UI 已建立 / 修復"
    );


    return popup;

}


/* =========================================================
提醒 Popup CSS
========================================================= */

function ensureReminderStyles() {

    if (
        document.querySelector(
            "#yao-reminder-style"
        )
    ) {

        return;

    }


    const style =
        document.createElement(
            "style"
        );


    style.id =
        "yao-reminder-style";


    style.textContent = `

        #reminderPopup {

            position:fixed;

            inset:0;

            z-index:99999;

            display:flex;

            align-items:center;

            justify-content:center;

            padding:20px;

            background:
                rgba(0,0,0,.68);

            backdrop-filter:
                blur(5px);

        }


        #reminderPopup.hidden {

            display:none;

        }


        .yao-reminder-box {

            width:
                min(560px, 100%);

            max-height:
                calc(100vh - 40px);

            overflow:auto;

            background:
                #ffffff;

            color:
                #111827;

            border-radius:
                24px;

            box-shadow:
                0 30px 80px
                rgba(0,0,0,.35);

            overflow:hidden;

            animation:
                yaoReminderIn
                .25s ease;

        }


        .yao-reminder-top {

            padding:
                24px 26px;

            background:
                linear-gradient(
                    135deg,
                    #dc2626,
                    #b91c1c
                );

            color:#fff;

        }


        .yao-reminder-title {

            font-size:
                25px;

            font-weight:
                800;

            margin:0;

        }


        .yao-reminder-stage {

            margin-top:
                8px;

            font-size:
                14px;

            opacity:.92;

        }


        .yao-reminder-body {

            padding:
                26px;

        }


        .yao-reminder-project {

            font-size:
                15px;

            font-weight:
                700;

            color:
                #6b7280;

            margin-bottom:
                12px;

        }


        .yao-reminder-content {

            font-size:
                25px;

            font-weight:
                800;

            line-height:
                1.45;

            margin-bottom:
                20px;

        }


        .yao-reminder-time {

            padding:
                14px 16px;

            background:
                #f3f4f6;

            border-radius:
                12px;

            font-size:
                15px;

            color:
                #374151;

        }


        .yao-reminder-note {

            margin-top:
                14px;

            padding:
                14px 16px;

            background:
                #fff7ed;

            border-radius:
                12px;

            color:
                #7c2d12;

            line-height:
                1.6;

        }


        .yao-reminder-actions {

            margin-top:
                22px;

            display:flex;

            justify-content:flex-end;

            gap:10px;

        }


        #reminderPopupClose {

            border:0;

            border-radius:
                12px;

            padding:
                13px 25px;

            background:
                #111827;

            color:#fff;

            font-size:
                16px;

            font-weight:
                700;

            cursor:pointer;

            min-width:
                120px;

        }


        #reminderPopupClose:hover {

            opacity:.9;

        }


        #reminderPopupClose:focus {

            outline:
                3px solid
                rgba(59,130,246,.35);

            outline-offset:
                2px;

        }


        @keyframes yaoReminderIn {

            from {

                opacity:0;

                transform:
                    translateY(20px)
                    scale(.96);

            }

            to {

                opacity:1;

                transform:
                    translateY(0)
                    scale(1);

            }

        }


        body.reminder-popup-open {

            overflow:hidden;

        }


        @media (max-width:600px) {

            #reminderPopup {

                padding:
                    12px;

            }


            .yao-reminder-box {

                border-radius:
                    18px;

            }


            .yao-reminder-top {

                padding:
                    20px;

            }


            .yao-reminder-body {

                padding:
                    20px;

            }


            .yao-reminder-title {

                font-size:
                    22px;

            }


            .yao-reminder-content {

                font-size:
                    22px;

            }


            #reminderPopupClose {

                width:
                    100%;

            }

        }

    `;


    document.head.appendChild(
        style
    );

}


/* =========================================================
綁定提醒 Popup 事件
========================================================= */

function bindReminderPopupEvents() {

    const popup =
        document.querySelector(
            "#reminderPopup"
        );


    const closeButton =
        document.querySelector(
            "#reminderPopupClose"
        );


    if (closeButton) {

        /*
         * 使用 onclick，
         * 避免重複 addEventListener。
         */

        closeButton.onclick =
            acknowledgeAndCloseReminder;

    }


    if (popup) {

        popup.onclick =
            function (event) {

                if (
                    event.target ===
                    popup
                ) {

                    acknowledgeAndCloseReminder();

                }

            };

    }

}


/* =========================================================
確認 Popup 完整
========================================================= */

function isReminderUIReady() {

    const requiredIds = [

        "reminderPopup",
        "reminderPopupTitle",
        "reminderPopupStage",
        "reminderPopupProject",
        "reminderPopupContent",
        "reminderPopupTime",
        "reminderPopupNote",
        "reminderPopupClose"

    ];


    return requiredIds.every(
        id =>
            !!document.getElementById(id)
    );

}


/* =========================================================
顯示下一個提醒
========================================================= */

function showNextReminderPopup() {

    if (
        reminderPopupShowing
    ) {
        return;
    }


    if (
        reminderPopupQueue.length ===
        0
    ) {
        return;
    }


    const row =
        reminderPopupQueue.shift();


    showReminderPopup(
        row
    );

}


/* =========================================================
顯示提醒 Popup
========================================================= */

function showReminderPopup(row) {

    /*
     * 每次顯示前重新確認 UI。
     */

    ensureReminderUI();


    /*
     * 如果還是不完整，
     * 再嘗試一次重建。
     */

    if (
        !isReminderUIReady()
    ) {

        console.error(
            "YAO：提醒 Popup UI 不完整，嘗試重建。"
        );


        const oldPopup =
            document.querySelector(
                "#reminderPopup"
            );


        if (oldPopup) {

            oldPopup.remove();

        }


        ensureReminderUI();

    }


    /*
     * 最後仍然不存在，
     * 才算真正建立失敗。
     */

    if (
        !isReminderUIReady()
    ) {

        console.error(
            "YAO：提醒 Popup 建立失敗，保留提醒，不標記已確認。"
        );


        /*
         * 放回 Queue。
         */

        reminderPopupQueue.unshift(
            row
        );


        /*
         * 避免失敗後無限快速迴圈。
         */

        setTimeout(
            () => {

                if (
                    reminderPopupQueue.length &&
                    !reminderPopupShowing
                ) {

                    showNextReminderPopup();

                }

            },
            1000
        );


        return;

    }


    const backdrop =
        document.querySelector(
            "#reminderPopup"
        );


    const title =
        document.querySelector(
            "#reminderPopupTitle"
        );


    const projectBox =
        document.querySelector(
            "#reminderPopupProject"
        );


    const contentBox =
        document.querySelector(
            "#reminderPopupContent"
        );


    const timeBox =
        document.querySelector(
            "#reminderPopupTime"
        );


    const stageBox =
        document.querySelector(
            "#reminderPopupStage"
        );


    const noteBox =
        document.querySelector(
            "#reminderPopupNote"
        );


    const closeButton =
        document.querySelector(
            "#reminderPopupClose"
        );


    const project =
        row.project;


    reminderPopupCurrentRow =
        row;


    reminderPopupShowing =
        true;


    /*
     * 標題
     */

    title.textContent =
        row.stage === 2
        ?
        "⏰ 一小時前提醒"
        :
        "🔔 工作提醒";


    /*
     * 案場
     */

    projectBox.textContent =
        project
        ?
        `${project.code}｜${project.name}`
        :
        "未指定案場";


    /*
     * 工作
     */

    contentBox.textContent =
        row.item.title ||
        "未命名工作";


    /*
     * 工作時間 / 提醒時間
     */

    timeBox.textContent =
        `工作時間：${row.item.time || "09:00"}　｜　提醒時間：${row.time}`;


    /*
     * 提醒階段
     */

    stageBox.textContent =
        row.stage === 2
        ?
        "第二階段提醒：工作前 1 小時"
        :
        row.stage === 3 ? "到時間提醒" : `第一階段提醒：${row.label}`;


    /*
     * 備註
     */

    if (
        row.item.note &&
        String(row.item.note).trim()
    ) {

        noteBox.textContent =
            `備註：${row.item.note}`;

        noteBox.style.display =
            "block";

    }

    else {

        noteBox.textContent =
            "";

        noteBox.style.display =
            "none";

    }


    /*
     * 顯示 Popup。
     */

    backdrop.classList.remove(
        "hidden"
    );


    document.body.classList.add(
        "reminder-popup-open"
    );


    console.log(
        "YAO：顯示提醒 Popup",
        row
    );


    /*
     * Focus。
     */

    setTimeout(
        () => {

            if (closeButton) {

                closeButton.focus();

            }

        },
        100
    );


    /*
     * 瀏覽器標題短暫變化。
     */

    const oldTitle =
        document.title;


    document.title =
        "🔔 YAO 工作提醒";


    setTimeout(
        () => {

            if (
                document.title ===
                "🔔 YAO 工作提醒"
            ) {

                document.title =
                    oldTitle;

            }

        },
        5000
    );

}


/* =========================================================
「我知道了」並關閉提醒
========================================================= */

function acknowledgeAndCloseReminder() {

    if (
        !reminderPopupCurrentRow
    ) {

        closeReminderPopup();

        return;

    }


    const row =
        reminderPopupCurrentRow;


    const key =
        getReminderKey(
            row
        );


    /*
     * ★ 最重要
     *
     * 只有真正按下
     * 「我知道了」
     * 才寫入。
     */

    acknowledgeReminder(
        key
    );


    /*
     * 清除 Queue 中相同提醒。
     */

    reminderPopupQueue =
        reminderPopupQueue.filter(
            queued =>
                getReminderKey(
                    queued
                ) !== key
        );


    closeReminderPopup();

}


/* =========================================================
關閉提醒
========================================================= */

function closeReminderPopup(
    force = false
) {

    const backdrop =
        document.querySelector(
            "#reminderPopup"
        );


    if (backdrop) {

        backdrop.classList.add(
            "hidden"
        );

    }


    document.body.classList.remove(
        "reminder-popup-open"
    );


    reminderPopupShowing =
        false;


    reminderPopupCurrentRow =
        null;


    /*
     * 登出時清空 Queue。
     */

    if (force) {

        reminderPopupQueue = [];

        return;

    }


    /*
     * 繼續下一個提醒。
     */

    setTimeout(
        () => {

            showNextReminderPopup();

        },
        150
    );

}


/* =========================================================
ESC 關閉提醒
========================================================= */

document.addEventListener(
    "keydown",
    function (event) {

        if (
            event.key === "Escape" &&
            reminderPopupShowing
        ) {

            /*
             * ESC 視為「我知道了」。
             */

            acknowledgeAndCloseReminder();

        }

    }
);


/* =========================================================
提醒測試
=========================================================

登入 YAO 後，
開啟 Console 輸入：

testReminderPopup()

就會直接跳出測試提醒。

注意：
這只是測試畫面，
不會寫入 Firebase。

========================================================= */

function testReminderPopup() {

    if (!currentUser) {

        console.warn(
            "YAO：請先登入系統再測試提醒。"
        );

        return;

    }


    /*
     * 確保 Popup 已存在。
     */

    ensureReminderUI();


    const testProject =
        projects[0] ||
        {
            id:
                "test-project",

            code:
                "TEST",

            name:
                "測試案場"
        };


    const testItem = {

        id:
            "test-reminder-" +
            Date.now(),

        projectId:
            testProject.id,

        type:
            "查驗",

        date:
            getTodayISO(),

        time:
            "18:00",

        title:
            "這是一個提醒測試",

        note:
            "如果你看到這個視窗，代表 YAO Popup 正常。",

        reminder:
            "none",

        reminderOneHour:
            true,

        done:
            false

    };


    const testRow = {

        item:
            testItem,

        project:
            testProject,

        stage:
            2,

        date:
            getTodayISO(),

        time:
            "17:00",

        label:
            "提前 1 小時"

    };


    /*
     * 直接顯示測試。
     */

    reminderPopupQueue.push(
        testRow
    );


    showNextReminderPopup();

}


/* =========================================================
工作表單
========================================================= */

const itemForm =
    document.querySelector(
        "#itemForm"
    );


if (itemForm) {

    itemForm.addEventListener(
        "submit",
        async function (event) {

            event.preventDefault();


            const projectId =
                document.querySelector(
                    "#itemProject"
                ).value;


            if (!projectId) {

                alert(
                    "請先選擇案場。"
                );

                return;

            }


            const oneHourCheckbox =
                document.querySelector(
                    "#itemOneHourReminder"
                );


            const data = {

                projectId:
                    String(projectId),

                type:
                    document.querySelector(
                        "#itemType"
                    ).value,

                date:
                    document.querySelector(
                        "#itemDate"
                    ).value,

                time:
                    document.querySelector(
                        "#itemTime"
                    ).value,

                title:
                    document.querySelector(
                        "#itemTitle"
                    ).value.trim(),

                note:
                    document.querySelector(
                        "#itemNote"
                    ).value.trim(),

                reminder:
                    document.querySelector(
                        "#itemReminder"
                    ).value,

                reminderOneHour:
                    oneHourCheckbox
                    ?
                    oneHourCheckbox.checked
                    :
                    false,

                reminderAtTime: document.querySelector("#itemAtTimeReminder").checked,
                done:
                    false

            };
            Object.assign(data, readChecklistEditor());

            data.tgMinutes = telegramSchedule(data);
            data.tgScheduleVersion = 1;


            if (!data.title) {

                alert(
                    "請輸入工作內容。"
                );

                return;

            }


            try {

                if (
                    editingItemId !==
                    null
                ) {

                    const oldItem =
                        items.find(
                            x =>
                                String(x.id) ===
                                String(editingItemId)
                        );


                    await quickWrite(updateDoc(
                        doc(
                            db,
                            "users",
                            currentUser.uid,
                            "items",
                            String(editingItemId)
                        ),
                        {

                            ...data,

                            done:
                                oldItem?.done ||
                                false

                        }
                    ));


                    /*
                     * 修改後讓提醒重新計算。
                     */

                    clearReminderHistoryForItem(
                        editingItemId
                    );


                    reminderPopupQueue =
                        reminderPopupQueue.filter(
                            row =>
                                String(row.item.id) !==
                                String(editingItemId)
                        );


                    toast(
                        "資料已修改"
                    );

                }

                else {

                    const sourceNote=inboxNotes.find(n=>String(n.id)===String(pendingInboxNoteId));
                    if (sourceNote?.captureSource==='quick') {
                        const sourceId=String(pendingInboxNoteId);
                        const target=doc(userCollection('items'),'converted-'+sourceId);
                        const source=doc(userCollection('inboxNotes'),sourceId);
                        // 先在手機上完成（不用等雲端來回），背景同步。
                        const original=inboxNotes.find(n=>String(n.id)===sourceId);
                        const batch=writeBatch(db);
                        batch.set(target,{...data,createdAt:Date.now(),sourceCaptureId:sourceId,originalText:original?.text||'',reminderRequest:original?.reminderRequest||''});
                        batch.delete(source);
                        await quickWrite(batch.commit());
                        pendingInboxNoteId=null;
                    } else {
                        await quickWrite(setDoc(doc(userCollection('items')),data));
                        if(pendingInboxNoteId)await removePendingInboxNoteAfterSave();
                    }


                    toast(
                        "資料已新增"
                    );

                }


                closeItemModal();
                window.dispatchEvent(new Event('yao:item-saved'));

            }

            catch (error) {

                console.error(
                    "資料儲存失敗:",
                    error
                );


                toast(
                    "資料儲存失敗"
                );

            }

        }
    );

}


/* =========================================================
清除某筆工作舊提醒記錄
========================================================= */

function clearReminderHistoryForItem(
    itemId
) {

    const acknowledged =
        getAcknowledgedReminderKeys();


    let changed =
        false;


    Object.keys(acknowledged)
        .forEach(
            key => {

                if (
                    key.includes(
                        `|${itemId}|`
                    )
                ) {

                    delete acknowledged[key];

                    changed = true;

                }

            }
        );


    if (!changed)
        return;


    try {

        localStorage.setItem(
            REMINDER_STORAGE_KEY,
            JSON.stringify(
                acknowledged
            )
        );

    }

    catch (error) {

        console.error(
            error
        );

    }

}


/* =========================================================
案場表單
========================================================= */

const projectForm =
    document.querySelector(
        "#projectForm"
    );


if (projectForm) {

    projectForm.addEventListener(
        "submit",
        async function (event) {

            event.preventDefault();


            const name =
                document.querySelector(
                    "#projectName"
                ).value.trim();


            const address =
                document.querySelector(
                    "#projectAddress"
                ).value.trim();


            const contact =
                document.querySelector(
                    "#projectContact"
                ).value.trim();


            const phone =
                document.querySelector(
                    "#projectPhone"
                ).value.trim();


            const note =
                document.querySelector(
                    "#projectNote"
                ).value.trim();


            if (!name) {

                alert(
                    "請輸入案場名稱。"
                );

                return;

            }


            try {

                if (
                    editingProjectId !==
                    null
                ) {

                    const oldProject =
                        getProject(
                            editingProjectId
                        );


                    await updateDoc(
                        doc(
                            db,
                            "users",
                            currentUser.uid,
                            "projects",
                            String(editingProjectId)
                        ),
                        {

                            name,

                            address,

                            contact,

                            phone,

                            note,

                            archived:
                                oldProject?.archived ||
                                false

                        }
                    );


                    toast(
                        "案場資料已修改"
                    );

                }

                else {

                    const newProject = {

                        code:
                            getNextProjectCode(),

                        name,

                        address,

                        contact,

                        phone,

                        note,

                        archived:
                            false

                    };


                    await addDoc(
                        userCollection("projects"),
                        newProject
                    );


                    toast(
                        `案場 ${newProject.code} 已建立`
                    );

                }


                closeProjectModal();

            }

            catch (error) {

                console.error(
                    "案場儲存失敗:",
                    error
                );


                toast(
                    "案場儲存失敗"
                );

            }

        }
    );

}


/* =========================================================
選單
========================================================= */

const nav =
    document.querySelector(
        "#nav"
    );


if (nav) {

    nav.addEventListener(
        "click",
        function (event) {

            const button =
                event.target.closest(
                    ".nav-item"
                );


            if (!button)
                return;


            currentPage =
                button.dataset.page;


            render();

        }
    );

}


/* =========================================================
快速新增
========================================================= */

const quickAddBtn =
    document.querySelector(
        "#quickAddBtn"
    );


if (quickAddBtn) {

    quickAddBtn.onclick =
        function () {

            openInboxModal();

        };

}


const mobileQuickNoteBtn =
    document.querySelector(
        "#mobileQuickNoteBtn"
    );


if (mobileQuickNoteBtn) {

    mobileQuickNoteBtn.onclick =
        function () {

            openInboxModal();

        };

}


const headerAddBtn =
    document.querySelector(
        "#headerAddBtn"
    );


if (headerAddBtn) {

    headerAddBtn.onclick =
        function () {

            if (currentPage === "administration") {
                administration.openNew();
            } else {
                openItemModal();
            }

        };

}


/* =========================================================
快速筆記事件
========================================================= */

const inboxForm =
    document.querySelector("#inboxForm");

if (inboxForm) {

    inboxForm.addEventListener(
        "submit",
        async function (event) {

            event.preventDefault();

            const text =
                document.querySelector("#inboxText")
                    ?.value
                    .trim();

            if (!text) {
                alert("請輸入要暫存的內容。");
                return;
            }

            try {

                await quickWrite(addDoc(
                    userCollection("inboxNotes"),
                    {
                        text,
                        createdAt: Date.now()
                    }
                ));

                closeInboxModal();
                toast("已放到待整理");

            }
            catch (error) {

                console.error("待整理儲存失敗:", error);
                toast("待整理儲存失敗");

            }

        }
    );

}


document
    .querySelector("#closeInboxModal")
    ?.addEventListener("click", closeInboxModal);

document
    .querySelector("#cancelInboxModal")
    ?.addEventListener("click", closeInboxModal);


/* =========================================================
關閉工作 Modal
========================================================= */

const closeItemBtn =
    document.querySelector(
        "#closeItemModal"
    );


if (closeItemBtn) {

    closeItemBtn.onclick =
        closeItemModal;

}


const cancelItemBtn =
    document.querySelector(
        "#cancelItemModal"
    );


if (cancelItemBtn) {

    cancelItemBtn.onclick =
        closeItemModal;

}


/* =========================================================
關閉案場 Modal
========================================================= */

const closeProjectBtn =
    document.querySelector(
        "#closeProjectModal"
    );


if (closeProjectBtn) {

    closeProjectBtn.onclick =
        closeProjectModal;

}


const cancelProjectBtn =
    document.querySelector(
        "#cancelProjectModal"
    );


if (cancelProjectBtn) {

    cancelProjectBtn.onclick =
        closeProjectModal;

}


/* =========================================================
背景點擊關閉工作 Modal
========================================================= */

const itemModal =
    document.querySelector(
        "#itemModal"
    );


if (itemModal) {

    itemModal.addEventListener(
        "click",
        function (event) {

            if (
                event.target.id ===
                "itemModal"
            ) {

                closeItemModal();

            }

        }
    );

}


/* =========================================================
背景點擊關閉案場 Modal
========================================================= */

const projectModal =
    document.querySelector(
        "#projectModal"
    );


if (projectModal) {

    projectModal.addEventListener(
        "click",
        function (event) {

            if (
                event.target.id ===
                "projectModal"
            ) {

                closeProjectModal();

            }

        }
    );

}


/* =========================================================
搜尋
========================================================= */

const searchInput =
    document.querySelector(
        "#searchInput"
    );


if (searchInput) {

    searchInput.addEventListener("input", event => {
        if (event.isComposing) return;
        clearTimeout(searchRenderTimer);
        searchRenderTimer = setTimeout(scheduleRender, 90);
    });
    searchInput.addEventListener("compositionend", scheduleRender);

}


/* =========================================================
全域函式
========================================================= */

window.editItem =
    editItem;

window.deleteItem =
    deleteItem;

window.toggleDone =
    toggleDone;

window.shareItem =
    shareItem;

window.openItemModal =
    openItemModal;

window.openInboxModal =
    openInboxModal;

window.organizeInboxNote =
    organizeInboxNote;

window.deleteInboxNote =
    deleteInboxNote;

window.renderProjects =
    renderProjects;

window.viewProject =
    viewProject;

window.openProjectModal =
    openProjectModal;

window.editProject =
    editProject;

window.deleteProject =
    deleteProject;

window.toggleArchive =
    toggleArchive;

window.goToPage =
    goToPage;

window.homeVoiceRecord =
    homeVoiceRecord;

window.yaoHomeVoice =
    homeVoiceRecord;

window.homeCloseout =
    homeCloseout;


/* =========================================================
行事曆全域函式
========================================================= */

window.changeCalendarMonth =
    changeCalendarMonth;

window.goCalendarToday =
    goCalendarToday;


/* =========================================================
提醒測試函式
========================================================= */

window.testReminderPopup =
    testReminderPopup;


/* =========================================================
初始化
========================================================= */

console.log(
    "========================================"
);

console.log(
    "YAO V5.1 Firebase 系統已啟動"
);

console.log(
    "YAO V5.1 提醒系統已啟動"
);

console.log(
    "提醒測試：登入後於 Console 輸入 testReminderPopup()"
);

console.log(
    "========================================"
);

// Field capture only writes existing user-scoped field collections.
// Administrative tasks and recurring templates remain exclusively in admin-store.js.
async function saveFieldCapture(text,options = {}) {
    if (!currentUser || !dataReady) throw new Error('請等待登入與資料載入完成。');
    if (currentPage === 'administration') throw new Error('請在行政工作台新增行政事項。');
    const requestId = String(options.requestId || '');
    if (!/^[A-Za-z0-9-]{8,90}$/.test(requestId)) throw new Error('儲存編號無效，請重新操作。');
    const plan=capturePlan(text,projects,options);
    const uid=currentUser.uid;
    const ref=doc(db,'users',uid,plan.collection,'quick-'+requestId);
    // 先寫進手機本機（畫面立即更新），再背景同步到雲端。
    // 以前用 transaction 必須等伺服器來回，手機訊號弱時會一直卡在「儲存中」。
    // 文件編號固定（quick-requestId），重送也只會寫同一筆，不會重複。
    const synced=setDoc(ref,plan.data);
    return {id:'quick-'+requestId,collection:plan.collection,parsed:plan.parsed,synced};
}
// 隨手記一鍵轉成工作：補上案場與日期即可；本機先完成、背景同步。
async function convertCaptureNote(id,{projectId,date}={}) {
    if (!currentUser) throw new Error('請先登入。');
    const note=inboxNotes.find(n=>String(n.id)===String(id));
    if (!note) throw new Error('找不到這筆隨手記，可能已經整理過了。');
    if (!projects.some(p=>!p.archived&&String(p.id)===String(projectId))) throw new Error('請先選擇案場。');
    if (!/^\d{4}-\d{2}-\d{2}$/.test(String(date||''))) throw new Error('請選擇日期。');
    const type=note.type&&note.type!=='紀錄'?note.type:'工作';
    const uid=currentUser.uid,batch=writeBatch(db);
    batch.set(doc(db,'users',uid,'items','converted-'+id),{
        createdAt:Date.now(),captureSource:'quick',sourceCaptureId:String(id),originalText:note.text||'',reminderRequest:note.reminderRequest||'',
        projectId:String(projectId),type,date,time:note.time||'',title:note.text||'',note:note.reminderRequest?'提醒要求（尚未設定）：'+note.reminderRequest:'',
        done:false,reminder:'none',reminderOneHour:false,reminderAtTime:false,tgMinutes:[],tgScheduleVersion:1,checks:note.checks||[],...(Array.isArray(note.checklist)?{checklist:note.checklist}:{})
    });
    batch.delete(doc(db,'users',uid,'inboxNotes',String(id)));
    return {synced:batch.commit()};
}
/* 編輯視窗裡的小清單：可以自己新增、改字、刪除、勾選。
   存成 checklist（文字陣列）＋ checks（已備好的序號）。 */
let checklistDraft = [];
function loadChecklistEditor(id) {
    // 編輯舊資料、或整理隨手記時才顯示「刪除」
    const del=document.getElementById('deleteItemFromModal');
    if (del) { const editing=id!==null&&id!==undefined; del.hidden=!(editing||pendingInboxNoteId); del.dataset.target=editing?'item:'+id:pendingInboxNoteId?'note:'+pendingInboxNoteId:''; }
    let source = null;
    if (id !== null && id !== undefined) source = items.find(x=>String(x.id)===String(id));
    else if (pendingInboxNoteId) source = inboxNotes.find(n=>String(n.id)===String(pendingInboxNoteId));
    const title = document.getElementById('itemTitle')?.value || '';
    const project = getProject(document.getElementById('itemProject')?.value)?.name || '';
    const list = source ? rowChecklist({...source,title:source.title||source.text||title}, project) : splitChecklist(title, project);
    const ticks = new Set((source?.checks||[]).map(Number));
    checklistDraft = list.map((text,i)=>({text,on:ticks.has(i)}));
    drawChecklistEditor();
}
function drawChecklistEditor() {
    const box = document.getElementById('itemChecklistEditor');
    if (!box) return;
    box.innerHTML = `<div class="ice-head"><strong>小清單</strong><small></small><button type="button" data-ice="split">從標題拆開</button></div>
    <ul>${checklistDraft.map((r,i)=>`<li><input type="checkbox" data-ice-on="${i}" ${r.on?'checked':''} aria-label="已備好"><input type="text" data-ice-text="${i}" value="${esc(r.text)}" placeholder="例如：泵浦啟動燈 ×3"><button type="button" data-ice-del="${i}" aria-label="刪除這項">✕</button></li>`).join('')}</ul>
    ${(()=>{const have=new Set(checklistDraft.map(r=>String(r.text).trim()));const list=frequentThings([...items,...inboxNotes.map(n=>({...n,title:n.text}))],id=>getProject(id)?.name||'',16,projects.map(p=>p.name)).filter(t=>![...have].some(h=>h.includes(t))).slice(0,10);return list.length?`<div class="ice-things">${list.map(t=>`<button type="button" data-ice-thing="${esc(t)}">＋${esc(t)}</button>`).join('')}</div>`:''})()}
    <button type="button" class="ice-add" data-ice="add">${checklistDraft.length?'＋ 新增一項':'＋ 小清單'}</button>`;
}
function readChecklistEditor() {
    const kept = checklistDraft.map(r=>({text:String(r.text||'').trim(),on:r.on})).filter(r=>r.text);
    return {checklist: kept.map(r=>r.text), checks: kept.map((r,i)=>r.on?i:-1).filter(i=>i>=0)};
}
document.addEventListener('input', e=>{const i=e.target.dataset?.iceText;if(i!==undefined&&checklistDraft[i])checklistDraft[i].text=e.target.value});
document.addEventListener('change', e=>{const i=e.target.dataset?.iceOn;if(i!==undefined&&checklistDraft[i])checklistDraft[i].on=e.target.checked});
document.addEventListener('click', e=>{
    const b=e.target.closest?.('#itemChecklistEditor button');if(!b)return;
    e.preventDefault();
    if (b.dataset.iceThing) { const empty=checklistDraft.findIndex(r=>!String(r.text).trim()); if(empty>=0) checklistDraft[empty].text=b.dataset.iceThing; else checklistDraft.push({text:b.dataset.iceThing,on:false}); drawChecklistEditor(); return; }
    if (b.dataset.ice==='add') { checklistDraft.push({text:'',on:false}); drawChecklistEditor(); document.querySelector(`[data-ice-text="${checklistDraft.length-1}"]`)?.focus(); }
    else if (b.dataset.ice==='split') { const project=getProject(document.getElementById('itemProject')?.value)?.name||''; const old=new Map(checklistDraft.map(r=>[r.text,r.on])); checklistDraft=splitChecklist(document.getElementById('itemTitle')?.value||'',project).map(text=>({text,on:Boolean(old.get(text))})); if(!checklistDraft.length)toast('標題裡沒有找到「以及、頓號、逗號」分開的項目'); drawChecklistEditor(); }
    else if (b.dataset.iceDel!==undefined) { checklistDraft.splice(Number(b.dataset.iceDel),1); drawChecklistEditor(); }
});
document.addEventListener('keydown', e=>{
    const i=e.target.dataset?.iceText; if(i===undefined||e.key!=='Enter'||e.isComposing)return;
    e.preventDefault(); checklistDraft.splice(Number(i)+1,0,{text:'',on:false}); drawChecklistEditor(); document.querySelector(`[data-ice-text="${Number(i)+1}"]`)?.focus();
});

// 編輯視窗的「刪除」：用原本的刪除流程（會先跳確認），刪掉後關閉視窗。
document.getElementById('deleteItemFromModal')?.addEventListener('click', async event => {
    event.preventDefault();
    const [kind,...rest]=String(event.currentTarget.dataset.target||'').split(':'),id=rest.join(':');
    if (!id) return;
    if (kind==='item') { await deleteItem(id); if (!items.some(x=>String(x.id)===String(id))) closeItemModal(); }
    else if (kind==='note') { await deleteInboxNote(id); if (!inboxNotes.some(x=>String(x.id)===String(id))) closeItemModal(); }
});

// 小清單「已備好」：只更新 checks 欄位，本機立即生效、背景同步。
async function toggleChecklistItem(source,id,index) {
    if (!currentUser) return;
    const list=source==='note'?inboxNotes:items,row=list.find(r=>String(r.id)===String(id));
    if (!row) return;
    const set=new Set((row.checks||[]).map(Number));set.has(index)?set.delete(index):set.add(index);
    const checks=[...set].sort((a,b)=>a-b);
    row.checks=checks;
    window.dispatchEvent(new Event('yao:rendered'));
    if (currentPage==='records') render();
    updateDoc(doc(db,'users',currentUser.uid,source==='note'?'inboxNotes':'items',String(id)),{checks}).catch(error=>{console.error(error);toast('勾選尚未同步，請再試一次')});
}
document.addEventListener('click',event=>{
    const b=event.target.closest?.('[data-tick]');if(!b)return;
    event.preventDefault();event.stopPropagation();
    const [source,...rest]=String(b.dataset.tickRow||'').split(':');
    toggleChecklistItem(source,rest.join(':'),Number(b.dataset.tick));
},true);
// 隨手記直接編輯（首頁、工作紀錄都能用）：改文字就好，不用先轉成工作。
async function editCaptureNote(id, text) {
    if (!currentUser) throw new Error('請先登入。');
    const value = String(text || '').trim();
    if (!value || value.length > 2000) throw new Error('請輸入 1–2000 字。');
    const note = inboxNotes.find(n => String(n.id) === String(id));
    if (!note) throw new Error('找不到這筆隨手記。');
    // 手動編過的清單保留；從文字自動拆的清單會跟著新文字重拆，勾選狀態重設避免對錯項。
    const patch = {text:value, updatedAt:Date.now()};
    if (!Array.isArray(note.checklist) && value !== note.text) patch.checks = [];
    await quickWrite(updateDoc(doc(db,'users',currentUser.uid,'inboxNotes',String(id)), patch));
}
function focusNoteEditor() {
    requestAnimationFrame(() => { const t = document.querySelector('[data-note-edit-text]'); if (t && document.activeElement !== t) { t.focus(); t.setSelectionRange(t.value.length, t.value.length); } });
}
document.addEventListener('input', event => { if (event.target.matches?.('[data-note-edit-text]')) noteEditing.text = event.target.value; });
let noteEditorFocused = false;
window.addEventListener('yao:before-render', () => { noteEditorFocused = Boolean(noteEditing.id && document.activeElement?.matches?.('[data-note-edit-text]')); });
window.addEventListener('yao:rendered', () => { if (noteEditorFocused) { noteEditorFocused = false; setTimeout(focusNoteEditor, 30); } });
document.addEventListener('click', async event => {
    const b = event.target.closest?.('[data-note-inline],[data-note-save],[data-note-cancel]');
    if (!b) return;
    event.preventDefault(); event.stopPropagation();
    if (b.dataset.noteInline) {
        const note = inboxNotes.find(n => String(n.id) === b.dataset.noteInline);
        if (!note) return;
        noteEditing.id = String(note.id); noteEditing.text = note.text || '';
        render(); focusNoteEditor();
    } else if (b.hasAttribute('data-note-cancel')) {
        noteEditing.id = ''; noteEditing.text = ''; render();
    } else if (b.dataset.noteSave) {
        b.disabled = true;
        try { await editCaptureNote(b.dataset.noteSave, noteEditing.text); noteEditing.id = ''; noteEditing.text = ''; toast('已儲存'); render(); }
        catch (error) { toast(error.message || '儲存失敗'); b.disabled = false; }
    }
}, true);

async function toggleCaptureNote(id) {
    if (!currentUser || currentPage === 'administration') return;
    const note=inboxNotes.find(n=>String(n.id)===String(id));
    if (!note) return;
    await quickWrite(updateDoc(doc(db,'users',currentUser.uid,'inboxNotes',String(id)),{done:!note.done}));
}
window.YaoWorkspace = Object.freeze({
    listProjects: () => currentUser ? projects.map(p => ({...p})) : [],
    listItems: (filtered = false) => currentUser ? (filtered ? filteredItems() : items).map(i => ({...i})) : [],
    listNotes: () => currentUser ? inboxNotes.map(n=>({...n})) : [],
    capture:saveFieldCapture,
    toggleNote:toggleCaptureNote,
    convertNote:convertCaptureNote,
    ready: () => Boolean(currentUser && dataReady),
    adminDue: () => { try { if (!currentUser || !administration.start) return null; administration.start(); return administration.isReady() ? administration.dueSoon() : null; } catch (error) { console.warn(error); return null; } },
    openAdmin: id => { document.querySelector('.nav-item[data-page="administration"]')?.click(); if (id) setTimeout(() => administration.openDetail(id), 120); }
});
window.dispatchEvent(new Event('yao:rendered'));
