(() => {
  const OUTPUT = "data-worktab-translation";
  const SKIP = `script,style,noscript,template,svg,math,canvas,iframe,object,audio,video,
    form,input,textarea,select,button,pre,[hidden],[aria-hidden="true"],[translate="no"],
    .notranslate,[${OUTPUT}],worktab-translation-widget`;
  const applied = new Map();
  let phase = "idle";
  let activeJob = null;
  let translationEnabled = false;
  let revisionShown;
  let statusRequest = 0;

  const cleanText = text => text.replace(/\s+/g, " ").trim();

  function hidesSubtree(style) {
    if (style.display === "none" || style.contentVisibility === "hidden" || style.opacity === "0")
      return true;
    // 跳过被裁剪到不可读大小、仅供辅助技术使用的节点。
    if (style.clipPath === "inset(50%)" ||
        (style.clip === "rect(0px, 0px, 0px, 0px)" && ["absolute", "fixed"].includes(style.position)))
      return true;
    return (style.clip !== "auto" || style.clipPath !== "none" || style.overflow === "hidden") &&
      parseFloat(style.width) <= 1 && parseFloat(style.height) <= 1;
  }

  function sourceValue(node) {
    return node.nodeType === Node.TEXT_NODE ? node.data : " ";
  }

  function collectBlocks() {
    if (!document.body || document.designMode === "on") return [];
    const styles = new WeakMap();
    const styleOf = element => {
      if (!styles.has(element)) styles.set(element, getComputedStyle(element));
      return styles.get(element);
    };
    if ([document.documentElement, document.body].some(node => node.matches(SKIP) || hidesSubtree(styleOf(node))))
      return [];
    const walker = document.createTreeWalker(document.body, NodeFilter.SHOW_ELEMENT | NodeFilter.SHOW_TEXT, {
      acceptNode(node) {
        if (node.nodeType === Node.TEXT_NODE) {
          const parent = node.parentElement;
          if (parent?.isContentEditable || parent?.matches("details:not([open])") ||
              styleOf(parent).visibility !== "visible") return NodeFilter.FILTER_REJECT;
          return NodeFilter.FILTER_ACCEPT;
        }
        if (node.matches(SKIP) || node.isContentEditable ||
            (node.parentElement?.matches("details:not([open])") && node.localName !== "summary"))
          return NodeFilter.FILTER_REJECT;
        if (hidesSubtree(styleOf(node))) return NodeFilter.FILTER_REJECT;
        if (node.localName === "br" && styleOf(node).visibility === "visible") return NodeFilter.FILTER_ACCEPT;
        return NodeFilter.FILTER_SKIP;
      },
    });
    const groups = [];
    let group;
    for (let node = walker.nextNode(); node; node = walker.nextNode()) {
      let anchor = node.parentElement;
      let reference = node;
      while (anchor !== document.body &&
          (styleOf(anchor).display.startsWith("inline") || styleOf(anchor).display === "contents")) {
        reference = anchor;
        anchor = anchor.parentElement;
      }
      if (group?.anchor !== anchor) {
        group = { anchor, sources: [] };
        groups.push(group);
      }
      group.sources.push({ node, value: sourceValue(node) });
      group.reference = reference;
    }
    const blocks = [];
    for (const group of groups) {
      group.text = cleanText(group.sources.map(source => source.value).join(""));
      if (!/\p{L}/u.test(group.text)) continue;
      group.key = group.sources.find(source => /\p{L}/u.test(source.value)).node;
      blocks.push(group);
    }
    return blocks;
  }

  function* createBatches(blocks) {
    const limit = 2600;
    let batch = [];
    let length = 0;
    for (const block of blocks) {
      let rest = block.text;
      while (rest.length) {
        let end = Math.min(rest.length, 1500);
        if (end < rest.length) {
          const boundary = Math.max(rest.lastIndexOf(" ", end - 1), rest.lastIndexOf("。", end - 1));
          if (boundary > end / 2) end = boundary + 1;
          if (/[\uD800-\uDBFF]/.test(rest[end - 1])) end--;
        }
        const text = rest.slice(0, end).trim();
        rest = rest.slice(end).trimStart();
        if (batch.length === 8 || length + text.length > limit) {
          yield batch;
          batch = [];
          length = 0;
        }
        batch.push({ block, text, last: !rest.length });
        length += text.length;
      }
    }
    if (batch.length) yield batch;
  }

  function renderTranslation(block, text, language) {
    if (!block.anchor.isConnected || block.reference.parentElement !== block.anchor ||
        block.sources.some(source => !block.anchor.contains(source.node) || sourceValue(source.node) !== source.value))
      return false;
    let node = null;
    if (cleanText(text) !== block.text) {
      node = document.createElement("span");
      node.setAttribute(OUTPUT, "");
      node.lang = language;
      node.dir = "auto";
      node.textContent = text;
      block.reference.after(node);
    }
    applied.set(block.key, { node, text: block.text, anchor: block.anchor });
    return true;
  }

  async function request(type, payload = {}) {
    const response = await chrome.runtime.sendMessage({ type, ...payload });
    if (!response?.ok) throw new Error(response?.error || "WorkTab 暂不可用，请刷新网页后重试");
    return response.data;
  }

  function element(tag, text) {
    const node = document.createElement(tag);
    if (text) node.textContent = text;
    if (tag === "button") node.type = "button";
    return node;
  }

  const host = element("worktab-translation-widget");
  const shadow = host.attachShadow({ mode: "closed" });
  const stylesheet = new CSSStyleSheet();
  stylesheet.replaceSync(`
    *, *::before, *::after { box-sizing: border-box; }
    [hidden] { display: none !important; }
    button { font: inherit; color: inherit; cursor: pointer; touch-action: manipulation; }
    button:focus-visible { outline: 2px solid #6f97ff; outline-offset: 2px; }
    .trigger {
      display: grid; place-items: center; width: 44px; height: 44px; margin: 0 0 0 auto; padding: 0;
      border: 1px solid #ffffff70; border-radius: 14px; color: #fff;
      background: linear-gradient(145deg, #6588fb, #385bd2);
      box-shadow: 0 4px 14px #263a7952, inset 0 1px #ffffff38;
    }
    .trigger:hover, .trigger[aria-expanded="true"] {
      background: linear-gradient(145deg, #5378f6, #2c4abe);
    }
    .progress {
      position: absolute; right: -5px; bottom: -5px; width: 54px; height: 54px; pointer-events: none;
      filter: drop-shadow(0 0 1px #ffffffb3);
    }
    .progress svg { display: block; width: 100%; height: 100%; fill: none; }
    .progress-track { stroke: #385292; stroke-opacity: .5; stroke-width: 2; }
    .progress-fill {
      stroke: #2261ff; stroke-width: 2.6; stroke-linecap: round; stroke-dasharray: 100;
      stroke-dashoffset: 100; transition: stroke-dashoffset 180ms ease-out;
    }
    .progress[data-waiting] .progress-fill {
      stroke-dasharray: 17 83; stroke-dashoffset: 0; animation: advance 1.4s linear infinite;
    }
    @keyframes advance { to { stroke-dashoffset: -100; } }
    @media (prefers-reduced-motion: reduce) {
      .progress-fill { transition: none; }
      .progress[data-waiting] .progress-fill { animation: none; }
    }
    .panel {
      --surface: #fff; --border: #e0e8f7; --ink: #202d45; --subtle: #52647e;
      --accent: #315ad1; --tile: #edf2ff; --hover: #f2f5fd;
      position: absolute; right: 0; bottom: 54px; width: min(242px, calc(100vw - 32px));
      max-height: calc(100vh - max(16px, env(safe-area-inset-bottom)) - 64px);
      overflow: auto; padding: 9px;
      border: 1px solid var(--border); border-radius: 16px;
      color: var(--ink); background: var(--surface); box-shadow: 0 8px 28px #172d6138;
      font: 14px/1.45 system-ui, sans-serif;
    }
    @media (prefers-color-scheme: dark) {
      .panel {
        --surface: #1e2a41; --border: #48587b; --ink: #f0f4ff; --subtle: #b9c6e2;
        --accent: #d3dfff; --tile: #2c3c63; --hover: #303e5b;
      }
    }
    strong { display: block; padding: 5px 8px 7px; font-size: 13px; }
    .panel button { border: 0; border-radius: 8px; background: transparent; }
    .panel button:not(:disabled):hover { background: var(--hover); }
    .panel button:disabled { cursor: wait; opacity: .6; }
    .action {
      display: flex; align-items: center; gap: 10px; width: 100%; min-height: 42px;
      text-align: start; padding: 5px 7px; font-weight: 550;
    }
    .action-icon {
      display: grid; place-items: center; flex: 0 0 28px; height: 28px; border-radius: 8px;
      color: var(--accent); background: var(--tile);
    }
    p { margin: 5px 7px; color: var(--subtle); font-size: 12px; overflow-wrap: anywhere; }
    p:empty { margin: 0; }
    .save-status:not(:empty) { color: var(--accent); }
    .translation { margin-top: 5px; padding-top: 5px; border-top: 1px solid var(--border); }
    .secondary { display: flex; flex-wrap: wrap; gap: 3px; padding-inline: 2px; }
    .secondary button { padding: 6px; color: var(--accent); font-size: 12px; }
  `);
  shadow.adoptedStyleSheets = [stylesheet];

  const svgNS = "http://www.w3.org/2000/svg";
  function glyph(path, size = 17, weight = 1.7) {
    const icon = document.createElementNS(svgNS, "svg");
    for (const [key, value] of Object.entries({
      viewBox: "0 0 24 24", width: size, height: size, fill: "none", stroke: "currentColor",
      "stroke-width": weight, "stroke-linecap": "round", "stroke-linejoin": "round", "aria-hidden": "true",
    })) icon.setAttribute(key, value);
    const line = document.createElementNS(svgNS, "path");
    line.setAttribute("d", path);
    icon.append(line);
    return icon;
  }

  function action(label, path) {
    const button = element("button");
    button.className = "action";
    const icon = element("span");
    icon.className = "action-icon";
    icon.append(glyph(path));
    button.append(icon, element("span", label));
    return button;
  }

  const trigger = element("button");
  trigger.className = "trigger";
  trigger.setAttribute("aria-label", "WorkTab 网页工具");
  trigger.setAttribute("aria-controls", "worktab-page-actions");
  trigger.setAttribute("aria-expanded", "false");
  trigger.title = "WorkTab 网页工具";
  trigger.append(glyph("M3.5 5.5 7.3 19l4.7-8.7 4.7 8.7 3.8-13.5", 25, 2.3));

  const progress = element("div");
  progress.className = "progress";
  progress.setAttribute("role", "progressbar");
  progress.setAttribute("aria-label", "网页翻译进度");
  const progressSvg = document.createElementNS(svgNS, "svg");
  progressSvg.setAttribute("viewBox", "0 0 54 54");
  progressSvg.setAttribute("aria-hidden", "true");
  const progressTrack = document.createElementNS(svgNS, "rect");
  for (const [key, value] of Object.entries({ x: 2, y: 2, width: 50, height: 50, rx: 16, pathLength: 100 }))
    progressTrack.setAttribute(key, value);
  const progressFill = progressTrack.cloneNode();
  progressTrack.classList.add("progress-track");
  progressFill.classList.add("progress-fill");
  progressSvg.append(progressTrack, progressFill);
  progress.append(progressSvg);

  const panel = element("section");
  panel.id = "worktab-page-actions";
  panel.className = "panel";
  panel.setAttribute("aria-label", "WorkTab 网页工具");
  panel.hidden = true;
  const favoriteButton = action("添加收藏", "M6 4h12v16l-6-4-6 4z");
  const shortcutButton = action("添加快捷方式", "M12 4H5a1 1 0 0 0-1 1v14a1 1 0 0 0 1 1h14a1 1 0 0 0 1-1v-7m-5-8h5v5m0-5-9 9");
  const saveStatus = element("p");
  saveStatus.className = "save-status";
  saveStatus.setAttribute("role", "status");
  saveStatus.setAttribute("aria-label", "保存结果");
  const tools = element("div");
  tools.className = "translation";
  const status = element("p");
  status.setAttribute("role", "status");
  status.setAttribute("aria-label", "翻译状态");
  const startButton = action("全文翻译", "M3 5.5h12M9 3v2.5m-4 3c1 2.5 3 4.5 6 6M13 5.5c-.8 4.5-3.8 8.2-9 11m9 3.5 4-9 4 9m-6.7-3h5.4");
  const stopButton = action("停止翻译", "M6 6h12v12H6z");
  const restoreButton = element("button", "恢复原文");
  const settingsButton = element("button", "翻译设置");
  const secondary = element("div");
  secondary.className = "secondary";
  secondary.append(restoreButton, settingsButton);
  tools.append(startButton, stopButton, status, secondary);
  panel.append(element("strong", "WorkTab 网页工具"), favoriteButton, shortcutButton, saveStatus, tools);
  shadow.append(trigger, progress, panel);

  const translationHint = () => translationEnabled
    ? "点击后将网页文字发往模型服务。"
    : "启用翻译并配置模型后可用。";

  function updateMenu(text) {
    status.textContent = text;
    const running = phase === "running";
    startButton.hidden = running;
    progress.hidden = !running;
    startButton.lastElementChild.textContent = {
      idle: "全文翻译", complete: "翻译新增内容", stopped: "继续翻译", failed: "继续翻译",
    }[phase] ?? "全文翻译";
    stopButton.hidden = !running;
    restoreButton.hidden = phase === "idle";
    settingsButton.hidden = !translationEnabled;
    secondary.hidden = restoreButton.hidden && settingsButton.hidden;
  }

  function showProgress(done = 0, total = 0) {
    const percent = total ? Math.min(100, 100 * done / total) : 0;
    progress.toggleAttribute("data-waiting", percent === 0);
    if (total) progress.setAttribute("aria-valuenow", String(Math.round(percent)));
    else progress.removeAttribute("aria-valuenow");
    progressFill.style.strokeDashoffset = String(100 - percent);
  }

  function toggleMenu(open) {
    panel.hidden = !open;
    trigger.setAttribute("aria-expanded", String(open));
  }

  async function savePage(type, added, duplicate) {
    if (favoriteButton.disabled || shortcutButton.disabled) return;
    favoriteButton.disabled = shortcutButton.disabled = true;
    saveStatus.textContent = "正在保存…";
    try {
      const { existing } = await request(type);
      saveStatus.textContent = existing ? duplicate : added;
    } catch (error) {
      saveStatus.textContent = error.message;
    } finally {
      favoriteButton.disabled = shortcutButton.disabled = false;
    }
  }

  function openSettings() {
    void request("translation-open-settings").catch(error => updateMenu(error.message));
  }

  function removeStaleTranslations(blocks) {
    const sources = new Map(blocks.map(block => [block.key, block]));
    for (const [key, record] of applied) {
      const block = sources.get(key);
      if (block?.anchor === record.anchor && block.text === record.text &&
          (!record.node || record.anchor.contains(record.node))) continue;
      record.node?.remove();
      applied.delete(key);
    }
  }

  async function translate() {
    if (activeJob) return;
    const jobId = Array.from(crypto.getRandomValues(new Uint8Array(16)),
      byte => byte.toString(16).padStart(2, "0")).join("");
    activeJob = jobId;
    phase = "running";
    showProgress();
    updateMenu("正在准备网页文本…");
    try {
      const { enabled, language, revision } = await request("translation-status");
      if (activeJob !== jobId) return;
      if (!enabled) throw new Error("请先在翻译设置中启用网页翻译");
      const blocks = collectBlocks();
      removeStaleTranslations(blocks);
      showProgress(applied.size, blocks.length);
      const remaining = blocks.filter(block => !applied.has(block.key));
      let changedDuringRequest = false;
      const fragments = new Map();
      for (const batch of createBatches(remaining)) {
        updateMenu(`正在翻译，已处理 ${applied.size} / ${blocks.length} 段…`);
        const { texts } = await request("translation-batch", { jobId, revision, texts: batch.map(item => item.text) });
        if (activeJob !== jobId) return;
        batch.forEach(({ block, last }, index) => {
          if (!fragments.has(block)) fragments.set(block, []);
          fragments.get(block).push(texts[index]);
          if (last) {
            const inserted = renderTranslation(block, fragments.get(block).join("\n"), language);
            if (!inserted) changedDuringRequest = true;
            fragments.delete(block);
          }
        });
        showProgress(applied.size, blocks.length);
      }
      phase = changedDuringRequest ? "stopped" : "complete";
      if (changedDuringRequest) updateMenu("网页内容已变化，可继续翻译更新后的段落。");
      else if (remaining.length) updateMenu(`已翻译 ${applied.size} 段，原文保留。`);
      else if (blocks.length) updateMenu(`已翻译 ${applied.size} 段，当前没有新增文本。`);
      else updateMenu("当前网页没有可翻译的文本。");
    } catch (error) {
      if (activeJob !== jobId) return;
      phase = "failed";
      updateMenu(`${error.message}。已处理 ${applied.size} 段。`);
    } finally {
      if (activeJob === jobId) activeJob = null;
    }
  }

  function cancel() {
    if (!activeJob) return;
    const jobId = activeJob;
    activeJob = null;
    void request("translation-cancel", { jobId }).catch(() => {});
  }

  function restore(message) {
    cancel();
    for (const { node } of applied.values()) node?.remove();
    applied.clear();
    phase = "idle";
    updateMenu(message);
  }

  async function refreshAccess() {
    const current = ++statusRequest;
    try {
      const { available, enabled, revision } = await request("translation-status");
      if (current !== statusRequest) return;
      const enabledChanged = enabled !== translationEnabled;
      translationEnabled = enabled;
      if (!available) {
        restore(translationHint());
        saveStatus.textContent = "";
        toggleMenu(false);
        host.remove();
        revisionShown = undefined;
        return;
      }
      if (enabledChanged || (revisionShown && revisionShown !== revision)) restore(translationHint());
      revisionShown = revision;
      if (!host.isConnected) document.documentElement.append(host);
    } catch {
      // 后台临时重启时保留当前显示，下一次聚焦时重新检查。
    }
  }

  trigger.addEventListener("click", event => {
    if (!event.isTrusted) return;
    toggleMenu(panel.hidden);
  });
  favoriteButton.addEventListener("click", event => {
    if (event.isTrusted) void savePage("page-tools-save-favorite", "已添加到收藏夹", "此网页已在收藏夹");
  });
  shortcutButton.addEventListener("click", event => {
    if (event.isTrusted) void savePage("page-tools-save-shortcut", "已添加到默认分类", "此网页已有快捷方式");
  });
  startButton.addEventListener("click", event => {
    if (!event.isTrusted) return;
    if (translationEnabled) void translate();
    else openSettings();
  });
  stopButton.addEventListener("click", event => {
    if (!event.isTrusted) return;
    cancel();
    phase = "stopped";
    updateMenu(`已停止，保留已处理的 ${applied.size} 段。`);
  });
  restoreButton.addEventListener("click", event => { if (event.isTrusted) restore("已恢复原文。"); });
  settingsButton.addEventListener("click", event => {
    if (event.isTrusted) openSettings();
  });
  shadow.addEventListener("keydown", event => {
    if (event.key === "Escape" && !panel.hidden) {
      event.stopPropagation();
      toggleMenu(false);
      trigger.focus();
    }
  });
  document.addEventListener("click", event => {
    if (!panel.hidden && !event.composedPath().includes(host)) toggleMenu(false);
  });
  chrome.runtime.onMessage.addListener(message => {
    if (message?.type === "translation-refresh") void refreshAccess();
    if (message?.type === "translation-retry" && phase === "running" && message.jobId === activeJob)
      status.textContent = `模型请求暂未成功，自动重试 ${message.retry}/${message.maxRetries}…`;
  });
  window.addEventListener("focus", () => void refreshAccess());
  window.addEventListener("pageshow", event => {
    if (event.persisted) void refreshAccess();
  });
  window.addEventListener("pagehide", () => {
    if (!activeJob) return;
    cancel();
    phase = "stopped";
    updateMenu("网页已离开，可继续翻译剩余段落。");
  });
  updateMenu(translationHint());
  void refreshAccess();
})();
