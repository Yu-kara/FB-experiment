// =========================================================================
// ★ プレビュー切り替えスイッチ ★
// true  : APIキーなしで「トップ画面〜AIとの会話画面」の流れを即座に確認できます
// false : 本番モード（同意確認 → パスワード認証 → トップ画面 → AI対話）で動作します
// =========================================================================
const PREVIEW_MODE = true; // 画面確認後、本番運用前に必ず false に戻す

// Cognition の Source code に貼り付ける jsPsych 8 / Survey 4 のコード（OpenAI API版・課題選択トップ画面付き）
// External JS: consent.js、questionnaire.js（同意・アンケート用、プレビューでも必須）、encrypted-api-key.js（本番用）を登録してください。
// External CSS: FB experiment.css の内容を Cognition.run に登録してください。
// Plugins: survey / html-button-response / call-function を有効にしてください。
// ESSAYS: 共通テーマと研究用作文2本を登録済み。誤りは原文のまま。
// consent.js: 本番前に研究実施者の所属・氏名・指導教員・連絡先を入力してください。

// ① 初期FBは表層的な誤りを優先し、後続対話は教師の指示に柔軟に対応
const SYSTEM_PROMPT = `あなたは教員の文章指導を支援するAIです。
【1回目の応答】
提示された学習者の文章を原文とし、日本語で【フィードバック案】の見出しを使って回答してください。
初期フィードバックでは文法・語彙・スペリングなど表層的な誤りを優先し、改善点と具体的な改善案（書き換え例を含む）を簡潔に提示してください。
内容・構成についても必要に応じて指摘して構いません。学習者の意図を根拠なく断定しないでください。

【2回目以降の応答】
最初に提示された学習者の文章を原文として参照し、これまでのやり取りと教員からの最新の追質問・修正指示を踏まえて、日本語で簡潔に応答してください。教員の指示に応じて内容・構成・文脈に関する改善にも対応してください。`;

// OpenAI の生成設定（必要に応じて model を "gpt-4o" や "gpt-4o-mini" 等に変更してください）
const SETTINGS = {
  model: "gpt-6-luna",
  reasoningEffort: "none",
  temperature: 0.3,
  maxOutputTokens: 8000
};

// 作文は2本のみ。条件×作文の4通りから参加者に指示された組み合わせを選択する。
// 作文1=A、作文2=B。テーマと本文を分離する。
const ESSAY_TOPIC = "Does advertising have too much influence on the way people spend money?";
const ESSAYS = [
  { essay_id: "essay_1", task_label: "作文1", essay_topic: ESSAY_TOPIC, essay_text: `Advertising has become an essential part of modern society. Many companies use persausive messages to encourage consumers to purchase their products. Although advertising provides useful informations about new products, it can also affect people's finantial decisions. Whether this influence is excessive depends on how individuals respond to advertisements.

People often purchase products who are promoted by famous celebrities. Such advertisements make products appear nice, even when their quality is uncertain. Since celebrities are familiar to many consumers, the products they recommend are likely to be more reliable. Consumers may also purchase products to repair everyday problems. However, they should avoid to buy unnecessary items simply because they are advertised.

Online advertisements appear on social media every day. Some people are more consious of their spending habits than others. Advertising also creates serious problems for young consumers. Companies need to compete with each other, and customers have different expectations about products.

In conclusion, advertising clearly influences the way people spend money. Nobody knows whether consumers become less dependent on advertising in the future. Advertising can be both beneficial and harmful to society. Therefore, people should consider its influence, although it is difficult to determine whether advertising itself is actually a problem.` },
  { essay_id: "essay_2", task_label: "作文2", essay_topic: ESSAY_TOPIC, essay_text: `Advertising plays an important role in a competetive economy. Companies use different strategies to attract customers and increase their sales. Although commerical messages can influence consumers' choices, they also help people discover products that meet their needs. The relationship between advertising and spending is therefore not particularly simple.

There are many websites which people can compare prices and read advertisements. These websites provide useful advices about available products. Consumers sometimes search a particular product through online advertisements. Since they can access more information, they are likely to make better financial decisions. However, businesses also use emotional messages to make their products seem good. Some consumers decide purchasing products without considering whether they actually need them.

Advertisements are often displayed during television programmes. Greater public awarness of advertising techniques is necessary. Older consumers may have different shopping habits from younger consumers. Furthermore, online shopping has become increasingly popular in recent years.

In conclusion, advertising can help consumers, but it can also encourage unnecessary spending. When people will encounter advertisements, they should think carefully about their purchasing decisions. Advertising is an important part of society, and its influence may be positive or negative depending on the circumstances. Both businesses and consumers have responsibilities in this situation.` }
];
const CONDITIONS = [
  { condition: "teacher_only", label: "教師単独FB" },
  { condition: "collaborative", label: "AI・教師協働FB" }
];
const TASKS = CONDITIONS.flatMap(group => ESSAYS.map(essay => ({
  ...essay,
  condition: group.condition,
  task_id: `${group.condition}_${essay.essay_id}`
})));
const REQUIRED_TASK_COUNT = CONDITIONS.length; // 一人につき各条件1課題、計2課題

function isTaskSelectable(task) {
  // 完了済みの同一組み合わせのみ再実施可能（別条件との作文重複を防止）
  if (completedTaskIds.has(task.task_id)) return true;
  const completed = TASKS.filter(t => completedTaskIds.has(t.task_id));
  return !completed.some(t => t.condition === task.condition || t.essay_id === task.essay_id);
}

// 同意文はCognition.runの External JS に登録した consent.js から取得する。
// 外部JSが未登録・壊れている場合、同意なしに実験が進まないようにする。
let consentHtml = "";
let consentVersion = null;

function loadConsentFromExternalJS() {
  const source = window.RESEARCH_CONSENT;
  if (!source || typeof source.html !== "string" || !source.html.trim()) {
    throw new Error("External JSにconsent.jsが登録されていないか、正しく読み込めていません。");
  }
  const parsed = new DOMParser().parseFromString(source.html, "text/html");
  const main = parsed.querySelector("#research-consent-content");
  if (!main || !main.textContent.trim()) {
    throw new Error("consent.jsに研究説明文が見つかりません。");
  }
  if (!PREVIEW_MODE && main.textContent.includes("【")) {
    throw new Error("研究者情報が未入力です。consent.jsの【...】を編集してください。");
  }
  const version = main.getAttribute("data-consent-version");
  if (!version) throw new Error("consent.jsのdata-consent-versionが未設定です。");
  // 表示本文にスクリプトやイベント属性を含めない
  main.querySelectorAll("script,iframe,object,embed,form,input,button,style,link,base").forEach(el => el.remove());
  main.querySelectorAll("*").forEach(el => {
    Array.from(el.attributes).forEach(attr => {
      if (/^on/i.test(attr.name)) el.removeAttribute(attr.name);
      if ((attr.name === "href" || attr.name === "src") &&
          !/^(https:\/\/|#)/i.test(attr.value)) el.removeAttribute(attr.name);
    });
  });
  consentHtml = main.outerHTML;
  consentVersion = version;
}

// スタイルは Cognition.run の External CSS（FB experiment.css）に登録してください。

// セッション状態管理変数
let password = null;
let participantId = "";
let selectedTask = null;
let currentAttemptId = 0;
let currentAttemptUid = null;
const sessionId = (typeof crypto !== "undefined" && typeof crypto.randomUUID === "function")
  ? crypto.randomUUID()
  : `session_${Date.now()}_${Math.random().toString(36).slice(2)}`;
let shouldExitSession = false;
const completedTaskIds = new Set();
const completedTaskOrders = new Map();
let currentTaskOrder = null;

let pendingReviewAction = null;
let pendingFollowupText = null;
let teacherFinalDraft = "";
let taskStartedAt = null;
let loadingTimerId = null;

// プレビュー用のダミー履歴保持（課題IDごと）
const previewHistoryStore = {};

function clearLoadingTimer() {
  if (loadingTimerId !== null) {
    clearInterval(loadingTimerId);
    loadingTimerId = null;
  }
}

const jsPsych = initJsPsych({
  on_finish: () => {
    clearLoadingTimer();
    password = null;
    if (window.FeedbackUtils && typeof FeedbackUtils.clearKey === "function") {
      FeedbackUtils.clearKey();
    }
    jsPsych.getDisplayElement().textContent = "お疲れさまでした。実験担当者に連絡してください。";
  }
});

jsPsych.data.addProperties({ session_id: sessionId });

// プレビュー専用の例文。研究用のTASKSには使用しない。
const PREVIEW_ESSAY = "I likes English because it is very interesting. I study English every days.";

function escapeHtml(str) {
  return String(str ?? "")
    .replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");
}

function getEssayText(task) {
  return (typeof task.essay_text === "string" && task.essay_text.trim())
    ? task.essay_text
    : (PREVIEW_MODE ? PREVIEW_ESSAY : "");
}

function buildTaskEssayHtml(task, extraClass = "") {
  const cls = extraClass ? `task-essay-box ${extraClass}` : "task-essay-box";
  return `<div class="${cls}">
    <div class="task-essay-heading">${escapeHtml(task.task_label)}：作文</div>
    <div class="task-essay-content">
      <div class="task-essay-topic"><div class="task-essay-topic-label">作文テーマ</div><div lang="en">${escapeHtml(task.essay_topic)}</div></div>
      <div class="task-essay-text" lang="en">${escapeHtml(getEssayText(task))}</div>
    </div>
  </div>`;
}

// ChatGPT風の時系列チャットHTMLを生成
function buildChatThreadHtml(generations, pastReviews) {
  const latestIdx = generations.length - 1;
  const messageBlocks = [];

  for (let i = 0; i < generations.length; i++) {
    const isLatest = i === latestIdx;
    const aiLabel = i === 0 ? "AI（初期フィードバック）" : `AI（応答 ${i + 1}回目）`;
    const badgeHtml = isLatest ? `<span class="chat-badge-new">最新</span>` : "";
    const latestAttr = isLatest ? ` id="latest-ai-message"` : "";
    const latestClass = isLatest ? ` is-latest` : "";

    messageBlocks.push(`
      <div class="chat-row-ai"${latestAttr}>
        <div class="chat-meta-ai"><span>${escapeHtml(aiLabel)}</span> ${badgeHtml}</div>
        <div class="chat-bubble-ai${latestClass}">${escapeHtml(generations[i].ai_feedback)}</div>
      </div>
    `);

    if (pastReviews[i] && pastReviews[i].followup_prompt) {
      messageBlocks.push(`
        <div class="chat-row-user">
          <div class="chat-meta-user">あなた（追質問 ${i + 1}回目）</div>
          <div class="chat-bubble-user">${escapeHtml(pastReviews[i].followup_prompt)}</div>
        </div>
      `);
    }
  }

  return `
    <div class="chat-window-wrapper">
      <div class="chat-window-topbar">
        <span>AIとの対話履歴（全 ${generations.length} 件の応答）</span>
        <span>↑↓ スクロールで過去のやり取りを参照できます</span>
      </div>
      <div class="chat-thread-container" id="chat-thread-container">
        ${messageBlocks.join("")}
      </div>
    </div>
  `;
}

function scrollToLatestMessage() {
  setTimeout(() => {
    const container = document.getElementById("chat-thread-container");
    const latestMsg = document.getElementById("latest-ai-message");
    if (container && latestMsg) {
      container.scrollTop = Math.max(0, latestMsg.offsetTop - container.offsetTop - 12);
    }
  }, 60);
}

// 1. 研究参加の説明と同意確認（本文は External JS の consent.js から取得）
const consent = {
  type: jsPsychHtmlButtonResponse,
  data: { feedback_phase: "consent" },
  stimulus: () => `${PREVIEW_MODE ? '<p class="preview-banner">【プレビュー】AI通信は行いません。プレビューデータは研究分析に使用しないでください。</p>' : ""}${consentHtml}`,
  choices: ["説明を理解し、研究参加に同意する", "同意しない"],
  on_finish: data => {
    data.consent_given = data.response === 0;
    data.consent_version = consentVersion;
  }
};

// 2. パスワード入力（本番モードのみ）
const passwordEntry = {
  type: jsPsychSurvey,
  min_width: "0px",
  data: { feedback_phase: "password_entry" },
  survey_json: {
    showQuestionNumbers: "off", showCompletedPage: false, completeText: "開始",
    elements: [{
      type: "text", name: "password", title: "実験用パスワード",
      inputType: "password", autocomplete: "off", isRequired: true,
      requiredErrorText: "パスワードを入力してください。"
    }]
  },
  on_finish: data => {
    password = data.response.password;
    delete data.response;
  }
};

// 3. OpenAI APIキー復号（本番モードのみ）
const authentication = {
  type: jsPsychCallFunction,
  async: true,
  data: { feedback_phase: "authentication" },
  func: done => {
    const suppliedPassword = password;
    password = null;
    if (!window.ENCRYPTED_API_KEY) {
      done({
        authentication_succeeded: false,
        authentication_error: "External JS に encrypted-api-key.js が設定されていません。"
      });
      return;
    }
    FeedbackUtils.decryptApiKey(window.ENCRYPTED_API_KEY, suppliedPassword, done);
  },
  on_finish: data => { Object.assign(data, data.value); delete data.value; }
};

const authenticationTimeline = {
  timeline: [passwordEntry, authentication],
  conditional_function: () => {
    if (PREVIEW_MODE) return false;
    return jsPsych.data.get().filter({ feedback_phase: "consent" }).last(1).values()[0].response === 0;
  }
};

const consentTimeline = {
  timeline: [consent]
};

// 4. トップ画面（実験参加者 識別NO入力 ＋ 課題選択メニュー）
const taskMenu = {
  type: jsPsychSurvey,
  min_width: "0px",
  data: { feedback_phase: "task_menu" },
  survey_json: {
    showQuestionNumbers: "off",
    showCompletedPage: false,
    showNavigationButtons: false,
    elements: [{ type: "html", name: "menu_view" }]
  },
  survey_function: survey => {
    selectedTask = null;
    shouldExitSession = false;

    const bannerHtml = PREVIEW_MODE
      ? `<div class="preview-banner">【デザイン確認用プレビューモード】API通信は行われません（本番時は PREVIEW_MODE = false に戻してください）</div>`
      : "";

    const taskCardsHtml = CONDITIONS.map(group => {
      const cards = TASKS.map((task, index) => ({ task, index }))
        .filter(({ task }) => task.condition === group.condition)
        .map(({ task, index }) => {
          const isDone = completedTaskIds.has(task.task_id);
          const canSelect = isTaskSelectable(task);
          const cardClass = isDone ? "task-card is-done" : "task-card";
          const badgeHtml = isDone
            ? `<span class="task-status-badge done">実施済み</span>`
            : canSelect ? `<span class="task-status-badge pending">未実施</span>`
              : `<span class="task-status-badge pending">選択不可</span>`;
          const btnText = isDone ? "もう一度開く" : "この作文で開始";
          return `
            <div class="${cardClass}">
              <div class="task-card-info">
                <span class="task-card-title">${escapeHtml(task.task_label)}</span>
                ${badgeHtml}
              </div>
              <button type="button" class="task-start-btn" data-task-index="${index}" ${canSelect ? "" : "disabled"}>${btnText}</button>
            </div>`;
        }).join("");
      return `<section class="task-condition-group">
        <h3 class="task-condition-heading">${escapeHtml(group.label)}</h3>
        <div class="task-card-list">${cards}</div>
      </section>`;
    }).join("");

    survey.getQuestionByName("menu_view").html = `
      ${bannerHtml}
      <div class="menu-container">
        <div class="menu-header">
          <h2 class="menu-title">課題選択メニュー</h2>
          <p class="menu-subtitle">研究者から指定された順序で、教師単独FB・AI協働FBの各1課題を選択してください。作文1・2は重複して使用できません。</p>
        </div>

        <div class="participant-id-box">
          <label for="input-participant-id" class="participant-id-label">
            実験参加者 識別NO <span class="participant-id-required">必須</span>
          </label>
          <input type="text" id="input-participant-id" class="participant-id-input"
            value="${escapeHtml(participantId)}"
            placeholder="例: P01 または 101" autocomplete="off">
          <div id="menu-id-error" class="menu-error-msg">※ 課題を開始する前に「実験参加者 識別NO」を入力してください。</div>
        </div>

        <div class="task-list-heading">課題一覧（実施する課題を選択）</div>
        <div class="task-card-list">
          ${taskCardsHtml}
        </div>

        <div class="menu-footer">
          <span class="menu-progress-text">完了状況: ${completedTaskIds.size} / ${REQUIRED_TASK_COUNT} 課題</span>
          <button type="button" id="btn-menu-exit" class="menu-finish-btn">${completedTaskIds.size >= REQUIRED_TASK_COUNT ? "アンケートへ進む" : "すべての実験を終了する"}</button>
        </div>
      </div>
    `;

    const bindMenuControls = () => {
      const idInput = document.getElementById("input-participant-id");
      const idError = document.getElementById("menu-id-error");
      const startButtons = document.querySelectorAll(".task-start-btn");
      const exitButton = document.getElementById("btn-menu-exit");

      if (idInput && !idInput.dataset.bound) {
        idInput.dataset.bound = "1";
        if (participantId) idInput.readOnly = true;
        idInput.addEventListener("input", () => {
          if (idInput.value.trim() && idError) idError.style.display = "none";
        });
      }

      startButtons.forEach(btn => {
        if (btn.dataset.bound) return;
        btn.dataset.bound = "1";
        btn.addEventListener("click", () => {
          const currentId = idInput ? idInput.value.trim() : "";
          if (!currentId) {
            if (idError) idError.style.display = "block";
            if (idInput) idInput.focus();
            return;
          }
          if (participantId && currentId !== participantId) {
            window.alert("参加者IDはこの実験中に変更できません。");
            return;
          }
          const taskIndex = Number(btn.getAttribute("data-task-index"));
          const nextTask = TASKS[taskIndex];
          if (!nextTask || !isTaskSelectable(nextTask)) {
            window.alert("各条件1課題ずつ、作文1・2を重複せず選択してください。");
            return;
          }
          if (!PREVIEW_MODE && !(typeof nextTask.essay_text === "string" && nextTask.essay_text.trim())) {
            window.alert("この課題の作文が未設定です。研究者がTASKSのessay_textを設定してください。");
            return;
          }
          if (!participantId) {
            participantId = currentId;
            jsPsych.data.addProperties({ participant_id: participantId });
          }
          selectedTask = nextTask;
          currentTaskOrder = completedTaskOrders.get(nextTask.task_id) || completedTaskIds.size + 1;
          teacherFinalDraft = "";
          taskStartedAt = new Date().toISOString();
          currentAttemptId += 1;
          currentAttemptUid = (typeof crypto !== "undefined" && typeof crypto.randomUUID === "function")
            ? crypto.randomUUID()
            : `${sessionId}_attempt_${currentAttemptId}`;
          shouldExitSession = false;
          survey.completeLastPage();
        });
      });

      if (exitButton && !exitButton.dataset.bound) {
        exitButton.dataset.bound = "1";
        exitButton.addEventListener("click", () => {
          const remaining = REQUIRED_TASK_COUNT - completedTaskIds.size;
          const confirmMsg = remaining > 0
            ? `まだ未実施の課題が ${remaining} 件あります。実験を終了してもよろしいですか？`
            : "アンケートへ進みますか？（回答は任意です）";
          if (!window.confirm(confirmMsg)) return;

          const currentId = idInput ? idInput.value.trim() : participantId;
          if (!participantId && currentId) {
            participantId = currentId;
            jsPsych.data.addProperties({ participant_id: participantId });
          }
          selectedTask = null;
          shouldExitSession = true;
          survey.completeLastPage();
        });
      }
    };

    survey.onAfterRenderPage.add(bindMenuControls);
    setTimeout(bindMenuControls, 50);
  },
  on_finish: data => {
    data.participant_id = participantId || null;
    data.menu_action = shouldExitSession ? "exit_experiment" : "select_task";
    data.selected_task_id = selectedTask ? selectedTask.task_id : null;
    data.selected_task_label = selectedTask ? selectedTask.task_label : null;
    data.essay_id = selectedTask ? selectedTask.essay_id : null;
    data.task_order = selectedTask ? currentTaskOrder : null;
    data.condition = selectedTask ? selectedTask.condition : null;
    data.attempt_id = selectedTask ? currentAttemptId : null;
    data.attempt_uid = selectedTask ? currentAttemptUid : null;
    data.selected_at = new Date().toISOString();
    delete data.response;
  }
};

// 5. 作文の事前確認
const taskIntro = {
  type: jsPsychSurvey,
  min_width: "0px",
  data: { feedback_phase: "task_intro" },
  survey_json: {
    showQuestionNumbers: "off", showCompletedPage: false, completeText: "AIに初期フィードバックを生成させる",
    elements: [{ type: "html", name: "task_essay_view" }]
  },
  survey_function: survey => {
    survey.getQuestionByName("task_essay_view").html = buildTaskEssayHtml(selectedTask, "task-intro-box");
    survey.completeText = selectedTask.condition === "teacher_only" ? "教師単独FBを開始" : "AIに初期フィードバックを生成させる";
  },
  on_finish: data => {
    data.participant_id = participantId;
    data.attempt_id = currentAttemptId;
    data.attempt_uid = currentAttemptUid;
    data.task_order = currentTaskOrder;
    data.task_id = selectedTask.task_id;
    data.task_label = selectedTask.task_label;
    data.condition = selectedTask.condition;
    data.essay_id = selectedTask.essay_id;
    data.essay_topic = selectedTask.essay_topic;
    data.essay_text = getEssayText(selectedTask);
    data.viewed_at = new Date().toISOString();
    delete data.response;
  }
};

// 6. AI生成（初回は作文テキスト、2ターン目以降は原文と対話履歴を送信）
const generation = {
  type: jsPsychCallFunction,
  async: true,
  on_load: () => {
    clearLoadingTimer();
    const count = jsPsych.data.get().filter({ feedback_phase: "generation", attempt_id: currentAttemptId }).count();
    const baseMsg = count === 0
      ? "課題の文章に対する初期フィードバックを生成しています..."
      : "追質問に対するAIの回答を生成しています...";
    const startMs = Date.now();
    const renderWait = () => {
      const sec = Math.floor((Date.now() - startMs) / 1000);
      jsPsych.getDisplayElement().innerHTML = `
        <div style="text-align:center; padding: 2rem 1rem;">
          <div class="ai-spinner"></div>
          <p style="font-weight:600; color:#1e293b; margin: 0.75rem 0 0.25rem;">${baseMsg}</p>
          <p style="font-size:0.88rem; color:#64748b; margin:0;">経過時間: ${sec}秒</p>
        </div>
      `;
    };
    renderWait();
    loadingTimerId = setInterval(renderWait, 1000);
  },
  data: { feedback_phase: "generation" },
  func: done => {
    const pastGenerations = jsPsych.data.get().filter({ feedback_phase: "generation", attempt_id: currentAttemptId }).values();
    const pastReviews = jsPsych.data.get().filter({ feedback_phase: "review", attempt_id: currentAttemptId }).values();
    const turnIndex = pastGenerations.length + 1;
    const isFirstTurn = turnIndex === 1;

    const essayText = getEssayText(selectedTask);
    const essayTopic = selectedTask.essay_topic;
    const essayInput = `【作文テーマ】\n${essayTopic}\n\n【学習者の文章（本文）】\n${essayText}`;
    let apiInputText = `${essayInput}\n\n上記のテーマに対する作文本文について初期フィードバック案を作成してください。テーマ文自体は添削対象ではありません。`;
    let userPromptInTurn = null;

    if (!isFirstTurn) {
      const historyLines = [essayInput, "作文テーマは添削対象ではありません。以下は、これまでのやり取りの履歴です。"];
      for (let i = 0; i < pastGenerations.length; i++) {
        historyLines.push(`【AIの回答（${i + 1}回目）】\n${pastGenerations[i].ai_feedback}`);
        if (pastReviews[i] && pastReviews[i].followup_prompt) {
          historyLines.push(`【教員からの追質問・修正指示（${i + 1}回目）】\n${pastReviews[i].followup_prompt}`);
        }
      }
      userPromptInTurn = pastReviews[pastReviews.length - 1].followup_prompt;
      historyLines.push("上記の学習者の文章とこれまでのやり取りを踏まえ、最新の教員からの追質問・修正指示に対して新たな回答を提示してください。");
      apiInputText = historyLines.join("\n\n");
    }

    const record = {
      participant_id: participantId,
      attempt_id: currentAttemptId,
      attempt_uid: currentAttemptUid,
      task_order: currentTaskOrder,
      task_id: selectedTask.task_id,
      task_label: selectedTask.task_label,
      condition: selectedTask.condition,
      essay_id: selectedTask.essay_id,
      essay_topic: essayTopic,
      essay_text: essayText,
      turn_index: turnIndex,
      user_prompt: userPromptInTurn,
      system_prompt: SYSTEM_PROMPT,
      api_input: apiInputText,
      model: SETTINGS.model,
      reasoning_effort: SETTINGS.reasoningEffort,
      temperature: SETTINGS.temperature,
      max_output_tokens: SETTINGS.maxOutputTokens,
      generated_at: new Date().toISOString()
    };

    // プレビューモード時はダミー応答を即座に返す
    if (PREVIEW_MODE) {
      setTimeout(() => {
        const dummyText = isFirstTurn
          ? `【フィードバック案】\n作品を読み進める中で気持ちが引き込まれていった様子が素直な言葉で書けており、読み手に熱意が伝わる良い文章です。\n\n■ 改善のポイント\n1. 「面白くなりました」という表現を、どのような感情や気づきがあったのか具体的に書き換えると、より説得力が増します。\n2. 後半の展開に触れる際は、一番心が動いた場面を1つ挙げて理由を添えてみましょう。`
          : `ご指示（「${userPromptInTurn}」）を踏まえて調整したダミー応答です。\n\n■ 修正フィードバック案\n生徒が自信を持って書き直せるよう、まずは良い点を具体的に褒めたうえで、「一番印象に残った場面を1つだけ詳しく書いてみよう」と声かけをする構成に整えました。`;
        done({ ...record, api_error: null, ai_feedback: dummyText, generation_attempt: 1 });
      }, 350);
      return;
    }

    if (!essayText.trim()) {
      done({ ...record, api_error: "作文が未設定です。", ai_feedback: null, generation_attempt: 0 });
      return;
    }
    FeedbackUtils.generate(
      { ...SETTINGS, systemPrompt: SYSTEM_PROMPT, text: apiInputText },
      result => done({ ...record, ...result })
    );
  },
  on_finish: data => {
    clearLoadingTimer();
    Object.assign(data, data.value);
    delete data.value;
  }
};

// 7. 左右2カラム対話画面（終了時に全会話履歴を自動集約して記録し、トップ画面へ戻る）
const reviewAndRefine = {
  type: jsPsychSurvey,
  min_width: "0px",
  data: { feedback_phase: "review" },
  survey_json: {
    widthMode: "responsive",
    showQuestionNumbers: "off",
    showCompletedPage: false,
    showNavigationButtons: false,
    elements: [
      { type: "html", name: "collaborative_workspace" }
    ]
  },
  survey_function: survey => {
    pendingReviewAction = null;
    pendingFollowupText = null;

    const generations = jsPsych.data.get().filter({ feedback_phase: "generation", attempt_id: currentAttemptId }).values();
    const pastReviews = jsPsych.data.get().filter({ feedback_phase: "review", attempt_id: currentAttemptId }).values();

    const bannerHtml = PREVIEW_MODE
      ? `<div class="preview-banner">【プレビューモード】参加者ID: ${escapeHtml(participantId)} ／ ${escapeHtml(selectedTask.task_label)}（API通信なし）</div>`
      : "";
    const workspaceClass = PREVIEW_MODE ? "split-workspace has-preview-banner" : "split-workspace";
    const essayPanelHtml = buildTaskEssayHtml(selectedTask);
    const chatThreadHtml = buildChatThreadHtml(generations, pastReviews);
    const composerHtml = `
      <div class="chat-composer-wrapper">
        <div id="chat-input-error" class="chat-input-error">追質問または修正指示を入力してください。</div>
        <div class="chat-composer">
          <textarea id="chat-followup-input" rows="2" placeholder="AIに追質問や修正指示を送る..."></textarea>
          <button type="button" id="btn-chat-send" class="chat-send-btn" title="送信">
            <span>送信</span>
            <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.5" stroke-linecap="round" stroke-linejoin="round"><line x1="12" y1="19" x2="12" y2="5"></line><polyline points="5 12 12 5 19 12"></polyline></svg>
          </button>
        </div>
        <div class="chat-footer-bar">
          <span class="chat-hint-text">※ 右の「送信」ボタン（または Ctrl+Enter）で追質問を送信できます</span>
          <button type="button" id="btn-chat-finish" class="chat-btn-finish">対話を終了して課題選択へ戻る</button>
        </div>
      </div>
    `;

    const teacherFeedbackHtml = `
      <div class="teacher-final-box">
        <label class="teacher-final-label" for="teacher-final-feedback">最終FB（教師が作成）</label>
        <textarea id="teacher-final-feedback" class="teacher-final-textarea" placeholder="AIとの対話を参考に、教師自身の最終フィードバックを入力してください。">${escapeHtml(teacherFinalDraft)}</textarea>
        <div id="teacher-final-error" class="chat-input-error">最終FBを入力してください。</div>
      </div>
    `;

    survey.getQuestionByName("collaborative_workspace").html = `
      ${bannerHtml}
      <div class="${workspaceClass}">
        <div class="workspace-left">
          ${chatThreadHtml}
          ${composerHtml}
        </div>
        <div class="workspace-right">
          ${essayPanelHtml}
          ${teacherFeedbackHtml}
        </div>
      </div>
    `;

    const bindControls = () => {
      scrollToLatestMessage();
      const inputEl = document.getElementById("chat-followup-input");
      const btnSend = document.getElementById("btn-chat-send");
      const btnFinish = document.getElementById("btn-chat-finish");
      const errBox = document.getElementById("chat-input-error");
      const finalInputEl = document.getElementById("teacher-final-feedback");
      const finalError = document.getElementById("teacher-final-error");
      if (finalInputEl && !finalInputEl.dataset.bound) {
        finalInputEl.dataset.bound = "1";
        finalInputEl.addEventListener("input", () => {
          teacherFinalDraft = finalInputEl.value;
          if (teacherFinalDraft.trim() && finalError) finalError.style.display = "none";
        });
      }

      const submitFollowup = () => {
        const text = inputEl ? inputEl.value.trim() : "";
        if (!text) {
          if (errBox) errBox.style.display = "block";
          if (inputEl) inputEl.focus();
          return;
        }
        if (errBox) errBox.style.display = "none";
        if (finalInputEl) teacherFinalDraft = finalInputEl.value;
        pendingReviewAction = "refine";
        pendingFollowupText = text;
        survey.completeLastPage();
      };

      if (inputEl && !inputEl.dataset.bound) {
        inputEl.dataset.bound = "1";
        inputEl.addEventListener("input", () => {
          inputEl.style.height = "auto";
          inputEl.style.height = Math.min(inputEl.scrollHeight, 120) + "px";
        });
        inputEl.addEventListener("keydown", e => {
          if ((e.ctrlKey || e.metaKey) && e.key === "Enter") {
            e.preventDefault();
            submitFollowup();
          }
        });
      }

      if (btnSend && !btnSend.dataset.bound) {
        btnSend.dataset.bound = "1";
        btnSend.addEventListener("click", submitFollowup);
      }

      if (btnFinish && !btnFinish.dataset.bound) {
        btnFinish.dataset.bound = "1";
        btnFinish.addEventListener("click", () => {
          const unsentText = inputEl ? inputEl.value.trim() : "";
          if (unsentText && !window.confirm("入力欄に未送信のメッセージがあります。送信せずに対話を終了して課題選択へ戻りますか？")) {
            return;
          }
          if (finalInputEl) teacherFinalDraft = finalInputEl.value;
          if (!teacherFinalDraft.trim()) {
            if (finalError) finalError.style.display = "block";
            if (finalInputEl) finalInputEl.focus();
            return;
          }
          pendingReviewAction = "finish";
          pendingFollowupText = null;
          survey.completeLastPage();
        });
      }
    };

    survey.onAfterRenderPage.add(bindControls);
    setTimeout(bindControls, 50);
  },
  on_finish: data => {
    const generations = jsPsych.data.get().filter({ feedback_phase: "generation", attempt_id: currentAttemptId }).values();
    const pastReviews = jsPsych.data.get().filter({ feedback_phase: "review", attempt_id: currentAttemptId }).values();
    const currentGen = generations[generations.length - 1];
    const action = pendingReviewAction || "finish";
    const followupPrompt = action === "refine" ? pendingFollowupText : null;

    data.participant_id = participantId;
    data.attempt_id = currentAttemptId;
    data.task_order = currentTaskOrder;
    data.task_id = selectedTask.task_id;
    data.task_label = selectedTask.task_label;
    data.condition = selectedTask.condition;
    data.essay_id = selectedTask.essay_id;
    data.essay_topic = selectedTask.essay_topic;
    data.essay_text = getEssayText(selectedTask);
    data.attempt_uid = currentAttemptUid;
    data.turn_index = generations.length;
    data.ai_feedback_reviewed = currentGen.ai_feedback;
    data.action = action;
    data.followup_prompt = followupPrompt;
    data.reviewed_at = new Date().toISOString();

    if (action === "finish") {
      completedTaskIds.add(selectedTask.task_id);
      completedTaskOrders.set(selectedTask.task_id, currentTaskOrder);

      const allReviews = [...pastReviews, { action, followup_prompt: null, rt: data.rt }];
      const structuredHistory = generations.map((gen, idx) => {
        const rev = allReviews[idx] || {};
        return {
          turn: gen.turn_index,
          user_prompt: gen.user_prompt || "（初回生成依頼：初期FB）",
          ai_feedback: gen.ai_feedback,
          action: rev.action || null,
          followup_prompt: rev.followup_prompt || null,
          generation_rt_ms: gen.rt,
          review_rt_ms: rev.rt || null
        };
      });

      const readableHistory = structuredHistory.map(item => {
        const lines = [
          `=== ターン ${item.turn} ===`,
          `[教員の指示] ${item.user_prompt}`,
          `[AIの応答]\n${item.ai_feedback}`
        ];
        if (item.followup_prompt) lines.push(`[教員の追質問] ${item.followup_prompt}`);
        return lines.join("\n");
      }).join("\n\n");

      data.task_completed = true;
      data.total_turns = generations.length;
      data.followup_count = generations.length - 1;
      data.initial_ai_output = generations[0].ai_feedback;
      data.teacher_final_feedback = teacherFinalDraft.trim();
      data.task_started_at = taskStartedAt;
      data.task_completed_at = new Date().toISOString();
      data.task_duration_ms = taskStartedAt ? Date.parse(data.task_completed_at) - Date.parse(taskStartedAt) : null;
      data.interaction_history_json = JSON.stringify(structuredHistory);
      data.interaction_history_text = readableHistory;
      teacherFinalDraft = "";
    }

    delete data.response;
  }
};

// 教師単独FB：AIの通信や生成を行わず、教師が最終FBを作成する
const teacherOnlyFeedback = {
  type: jsPsychSurvey,
  min_width: "0px",
  data: { feedback_phase: "teacher_only_feedback" },
  survey_json: {
    widthMode: "responsive",
    showQuestionNumbers: "off",
    showCompletedPage: false,
    showNavigationButtons: false,
    elements: [{ type: "html", name: "teacher_only_workspace" }]
  },
  survey_function: survey => {
    const bannerHtml = PREVIEW_MODE ? `<div class="preview-banner">【プレビューモード】教師単独FB（API通信なし）</div>` : "";
    survey.getQuestionByName("teacher_only_workspace").html = `
      ${bannerHtml}
      <div class="${PREVIEW_MODE ? "split-workspace teacher-only-workspace has-preview-banner" : "split-workspace teacher-only-workspace"}">
        <div class="workspace-left">
          ${buildTaskEssayHtml(selectedTask)}
        </div>
        <div class="workspace-right">
          <div class="teacher-only-notice">
            <h3>教師単独フィードバック</h3>
            <p>この課題ではAIを使用せず、教師自身でフィードバックを作成してください。</p>
          </div>
          <div class="teacher-final-box">
            <label for="teacher-only-final-feedback" class="teacher-final-label">最終FB（教師が作成）</label>
            <textarea id="teacher-only-final-feedback" class="teacher-final-textarea" placeholder="最終フィードバックを入力してください。">${escapeHtml(teacherFinalDraft)}</textarea>
            <div id="teacher-only-error" class="chat-input-error">最終FBを入力してください。</div>
            <div class="teacher-only-footer"><button type="button" id="teacher-only-finish" class="chat-btn-finish">最終FBを確定して課題選択へ戻る</button></div>
          </div>
        </div>
      </div>`;
    const bindControls = () => {
      const textarea = document.getElementById("teacher-only-final-feedback");
      const finish = document.getElementById("teacher-only-finish");
      const error = document.getElementById("teacher-only-error");
      if (textarea && !textarea.dataset.bound) {
        textarea.dataset.bound = "1";
        textarea.addEventListener("input", () => {
          teacherFinalDraft = textarea.value;
          if (teacherFinalDraft.trim() && error) error.style.display = "none";
        });
      }
      if (finish && !finish.dataset.bound) {
        finish.dataset.bound = "1";
        finish.addEventListener("click", () => {
          teacherFinalDraft = textarea ? textarea.value : "";
          if (!teacherFinalDraft.trim()) {
            if (error) error.style.display = "block";
            if (textarea) textarea.focus();
            return;
          }
          survey.completeLastPage();
        });
      }
    };
    survey.onAfterRenderPage.add(bindControls);
    setTimeout(bindControls, 50);
  },
  on_finish: data => {
    const completedAt = new Date().toISOString();
    data.participant_id = participantId;
    data.attempt_id = currentAttemptId;
    data.attempt_uid = currentAttemptUid;
    data.task_order = currentTaskOrder;
    data.task_id = selectedTask.task_id;
    data.task_label = selectedTask.task_label;
    data.condition = selectedTask.condition;
    data.essay_id = selectedTask.essay_id;
    data.essay_topic = selectedTask.essay_topic;
    data.essay_text = getEssayText(selectedTask);
    data.teacher_final_feedback = teacherFinalDraft.trim();
    data.initial_ai_output = null;
    data.interaction_history_json = "[]";
    data.interaction_history_text = "";
    data.total_turns = 0;
    data.followup_count = 0;
    data.task_completed = true;
    data.task_started_at = taskStartedAt;
    data.task_completed_at = completedAt;
    data.task_duration_ms = taskStartedAt ? Date.parse(completedAt) - Date.parse(taskStartedAt) : null;
    completedTaskIds.add(selectedTask.task_id);
    completedTaskOrders.set(selectedTask.task_id, currentTaskOrder);
    teacherFinalDraft = "";
    delete data.response;
  }
};

// 生成失敗時の案内
const generationFailure = {
  type: jsPsychHtmlButtonResponse,
  data: { feedback_phase: "generation_failure_notice" },
  stimulus: () => {
    const lastGen = jsPsych.data.get().filter({ feedback_phase: "generation", attempt_id: currentAttemptId }).last(1).values()[0];
    return `<p>AIの応答を取得できませんでした。課題選択画面に戻ります。</p>
      <p style="font-size:0.85rem; color:#64748b;">詳細: ${escapeHtml(lastGen?.api_error || "不明なエラー")}</p>`;
  },
  choices: ["課題選択へ戻る"],
  on_finish: data => {
    data.participant_id = participantId;
    data.attempt_id = currentAttemptId;
    data.attempt_uid = currentAttemptUid;
    data.task_id = selectedTask ? selectedTask.task_id : null;
  }
};

// 「対話を終了して課題選択へ戻る」が押されるまでループ
const collaborativeLoop = {
  timeline: [
    generation,
    {
      timeline: [reviewAndRefine],
      conditional_function: () => {
        const lastGen = jsPsych.data.get().filter({ feedback_phase: "generation", attempt_id: currentAttemptId }).last(1).values()[0];
        return !lastGen.api_error;
      }
    },
    {
      timeline: [generationFailure],
      conditional_function: () => {
        const lastGen = jsPsych.data.get().filter({ feedback_phase: "generation", attempt_id: currentAttemptId }).last(1).values()[0];
        return Boolean(lastGen.api_error);
      }
    }
  ],
  loop_function: () => {
    const lastGen = jsPsych.data.get().filter({ feedback_phase: "generation", attempt_id: currentAttemptId }).last(1).values()[0];
    if (lastGen.api_error) return false;

    const lastReview = jsPsych.data.get().filter({ feedback_phase: "review", attempt_id: currentAttemptId }).last(1).values()[0];
    return lastReview.action === "refine";
  }
};

// 選択された1つの課題を実行するサブタイムライン
const runSelectedTaskTimeline = {
  timeline: [
    taskIntro,
    { timeline: [teacherOnlyFeedback], conditional_function: () => selectedTask.condition === "teacher_only" },
    { timeline: [collaborativeLoop], conditional_function: () => selectedTask.condition === "collaborative" }
  ],
  conditional_function: () => !shouldExitSession && Boolean(selectedTask)
};

// トップ画面（課題選択）と選択課題の実行を繰り返すメインループ
const taskMenuLoop = {
  timeline: [taskMenu, runSelectedTaskTimeline],
  loop_function: () => !shouldExitSession,
  conditional_function: () => {
    const consentRow = jsPsych.data.get().filter({ feedback_phase: "consent" }).last(1).values()[0];
    if (!consentRow || consentRow.response !== 0) return false;
    if (PREVIEW_MODE) return true;
    const authRow = jsPsych.data.get().filter({ feedback_phase: "authentication" }).last(1).values()[0];
    return Boolean(authRow && authRow.authentication_succeeded);
  }
};

// 8. 両課題の完了後に1回だけアンケートを実施する。
// 質問項目・採点・CEFR換算は External JS (questionnaire.js) で管理する。
function questionnaireContext() {
  const rows = jsPsych.data.get().filter({ task_completed: true }).values();
  const context = { participant_id: participantId, questionnaire_preview: PREVIEW_MODE };
  for (const condition of ["teacher_only", "collaborative"]) {
    const matching = rows.filter(row => row.condition === condition);
    const last = matching[matching.length - 1];
    context[condition + "_attempt_uid"] = last?.attempt_uid ?? null;
    context[condition + "_essay_id"] = last?.essay_id ?? null;
    context[condition + "_task_order"] = last?.task_order ?? null;
    context[condition + "_completed_attempt_count"] = matching.length;
  }
  return context;
}
const postTaskQuestionnaire = {
  timeline: [],
  conditional_function: () => {
    const consentRow = jsPsych.data.get().filter({ feedback_phase: "consent" }).last(1).values()[0];
    if (!consentRow || consentRow.response !== 0 || completedTaskIds.size !== REQUIRED_TASK_COUNT) return false;
    if (PREVIEW_MODE) return true;
    const authRow = jsPsych.data.get().filter({ feedback_phase: "authentication" }).last(1).values()[0];
    return Boolean(authRow && authRow.authentication_succeeded);
  }
};

// 9. 終了画面
const sessionFinish = {
  type: jsPsychHtmlButtonResponse,
  data: { feedback_phase: "session_end" },
  stimulus: () => {
    const consentRow = jsPsych.data.get().filter({ feedback_phase: "consent" }).last(1).values()[0];
    if (!consentRow || consentRow.response !== 0) return "<p>研究参加に同意されなかったため、実験を終了しました。</p>";
    if (PREVIEW_MODE) {
      return `<p>プレビュー表示の確認が完了しました（参加者ID: ${escapeHtml(participantId || "未入力")}）。</p>
        <p style="font-size:0.9rem; color:#475569;">本番で実験を行う際は、コード先頭の <code>const PREVIEW_MODE = false;</code> に変更してください。</p>`;
    }
    const auth = jsPsych.data.get().filter({ feedback_phase: "authentication" }).last(1).values()[0];
    if (!auth || !auth.authentication_succeeded) {
      const reason = auth?.authentication_error || auth?.error || "パスワードが違うか、APIキーの復号に失敗しました。";
      return `<p>実験を開始できませんでした。実験者にお知らせください。</p><p style="font-size:0.85rem; color:#64748b;">理由: ${escapeHtml(reason)}</p>`;
    }
    return "<p>ご協力ありがとうございました。</p>";
  },
  choices: ["終了"]
};

// プレビューでも同意画面を確認できる。認証とAPI通信だけをスキップする。
const timeline = PREVIEW_MODE
  ? [consentTimeline, taskMenuLoop, postTaskQuestionnaire, sessionFinish]
  : [consentTimeline, authenticationTimeline, taskMenuLoop, postTaskQuestionnaire, sessionFinish];

const surveyStylesheet = document.createElement("link");
surveyStylesheet.rel = "stylesheet";
surveyStylesheet.href = "https://unpkg.com/@jspsych/plugin-survey@4.0.0/css/survey.min.css";
const feedbackUtilsScript = document.createElement("script");
feedbackUtilsScript.src = "https://cdn.jsdelivr.net/gh/kishiyamat/jspsych-openai-utils@1eb526cda0aad424f3efb4ddb1da926d099f5df1/dist/feedback-utils.js";
// External JSの同意文を読み込めない場合、同意画面なしで実験を開始しない。
function startExperiment() {
  try {
    loadConsentFromExternalJS();
  } catch (error) {
    document.body.textContent = "研究参加説明を読み込めませんでした。実験担当者に連絡してください。詳細: " + error.message;
    return;
  }
  try {
    if (typeof window.FB_QUESTIONNAIRE?.buildTrial !== "function") {
      throw new Error("questionnaire.js を External JS に登録してください。");
    }
    postTaskQuestionnaire.timeline = [window.FB_QUESTIONNAIRE.buildTrial({
      surveyPlugin: jsPsychSurvey,
      getContext: questionnaireContext
    })];
  } catch (error) {
    document.body.textContent = "アンケートを読み込めませんでした。実験担当者に連絡してください。詳細: " + error.message;
    return;
  }
  if (PREVIEW_MODE) {
    jsPsych.run(timeline);
    return;
  }
  feedbackUtilsScript.onload = () => jsPsych.run(timeline);
  feedbackUtilsScript.onerror = () => {
    document.body.textContent = "共通ライブラリを読み込めませんでした。ページを再読み込みしてください。";
  };
  document.head.append(feedbackUtilsScript);
}

surveyStylesheet.onload = startExperiment;
surveyStylesheet.onerror = () => {
  if (PREVIEW_MODE) {
    // プレビューは装飾用CSSが取得できなくても画面の機能を確認する。
    startExperiment();
  } else {
    document.body.textContent = "Surveyのスタイルを読み込めませんでした。ページを再読み込みしてください。";
  }
};
document.head.append(surveyStylesheet);