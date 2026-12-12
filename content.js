// Content Script for Wycinek Tekstu
(function () {
  if (window.__SCREEN_TEXT_SNIP_INITIALIZED__) {
    return;
  }
  window.__SCREEN_TEXT_SNIP_INITIALIZED__ = true;

  let isSnippingActive = false;
  let isDragging = false;
  let startX = 0;
  let startY = 0;
  let overlayEl = null;
  let selectionBoxEl = null;
  let dimBadgeEl = null;
  let svgBackdropEl = null;
  let floatingHudEl = null;
  let topBannerEl = null;
  let laserXEl = null;
  let laserYEl = null;
  let reticleEl = null;
  let reticleCoordsEl = null;
  let highlightEls = [];
  let currentExtraction = null;
  let userSettings = { autoCopy: true, format: "clean", soundEnabled: true };

  function loadSettings() {
    if (typeof chrome !== "undefined" && chrome.storage && chrome.storage.local) {
      chrome.storage.local.get(["autoCopy", "format", "soundEnabled"], (res) => {
        if (res.autoCopy !== undefined) userSettings.autoCopy = res.autoCopy;
        if (res.format !== undefined) userSettings.format = res.format;
        if (res.soundEnabled !== undefined) userSettings.soundEnabled = res.soundEnabled;
      });
    }
  }

  // Load initial settings & keep synced when changed in popup
  loadSettings();
  if (typeof chrome !== "undefined" && chrome.storage && chrome.storage.onChanged) {
    chrome.storage.onChanged.addListener((changes, areaName) => {
      if (areaName !== "local") return;
      if (changes.autoCopy) userSettings.autoCopy = changes.autoCopy.newValue;
      if (changes.format) userSettings.format = changes.format.newValue;
      if (changes.soundEnabled) userSettings.soundEnabled = changes.soundEnabled.newValue;
    });
  }

  // Listen for message from popup or background
  if (typeof chrome !== "undefined" && chrome.runtime && chrome.runtime.onMessage) {
    chrome.runtime.onMessage.addListener((req, _sender, sendResponse) => {
      if (req.action === "ACTIVATE_SNIPPER") {
        startSnipping();
        sendResponse({ ok: true });
      }
    });
  }

  // Direct keyboard shortcut in page (Alt+S, Alt+Shift+S, Ctrl+Shift+S, Cmd+Shift+S)
  window.addEventListener("keydown", (e) => {
    const isKeyS = e.key === "s" || e.key === "S";
    if (!isKeyS) return;

    const isAltS = e.altKey && !e.ctrlKey && !e.metaKey;
    const isShiftS = (e.altKey || e.ctrlKey || e.metaKey) && e.shiftKey;
    if (isAltS || isShiftS) {
      e.preventDefault();
      if (isSnippingActive) {
        cancelSnipping();
      } else {
        startSnipping();
      }
    }
  });

  function startSnipping() {
    // Refresh settings asynchronously without delaying overlay mount
    loadSettings();

    if (isSnippingActive && overlayEl && overlayEl.isConnected) {
      return;
    }
    if (isSnippingActive) {
      cancelSnipping();
    }

    isSnippingActive = true;
    clearHighlights();

    // Build overlay container synchronously for instant first-click feedback
    overlayEl = document.createElement("div");
    overlayEl.id = "screen-text-snip-overlay";

    // SVG backdrop with cutout
    svgBackdropEl = document.createElementNS("http://www.w3.org/2000/svg", "svg");
    svgBackdropEl.setAttribute("class", "sts-backdrop");
    svgBackdropEl.innerHTML = `<defs>
      <mask id="sts-mask">
        <rect width="100%" height="100%" fill="white" />
        <rect id="sts-cutout" x="0" y="0" width="0" height="0" fill="black" rx="4" />
      </mask>
    </defs>
    <rect width="100%" height="100%" fill="rgba(15, 23, 42, 0.45)" mask="url(#sts-mask)" />`;
    overlayEl.appendChild(svgBackdropEl);

    // Crosshair Laser Guides (hidden until first mousemove so they don't flash at 0,0)
    laserXEl = document.createElement("div");
    laserXEl.className = "sts-laser-x";
    laserXEl.style.display = "none";
    overlayEl.appendChild(laserXEl);

    laserYEl = document.createElement("div");
    laserYEl.className = "sts-laser-y";
    laserYEl.style.display = "none";
    overlayEl.appendChild(laserYEl);

    // Sniper Reticle
    reticleEl = document.createElement("div");
    reticleEl.className = "sts-reticle";
    reticleEl.style.display = "none";
    reticleEl.innerHTML = `
      <div class="sts-reticle-ring">
        <div class="sts-reticle-dot"></div>
      </div>
      <div class="sts-reticle-coords">0px, 0px</div>
    `;
    overlayEl.appendChild(reticleEl);
    reticleCoordsEl = reticleEl.querySelector(".sts-reticle-coords");

    // Top instruction banner
    topBannerEl = document.createElement("div");
    topBannerEl.className = "sts-top-banner";
    topBannerEl.innerHTML = `
      <span style="font-weight: 700; color: #818cf8;">TRYB WYCINANIA</span>
      <span style="color: #64748b;">·</span>
      <span>Przeciągnij myszką, by zaznaczyć tekst</span>
      <span style="color: #64748b;">·</span>
      <button class="sts-cancel-btn" id="sts-top-cancel">Anuluj (Esc)</button>
    `;
    overlayEl.appendChild(topBannerEl);

    // Selection box
    selectionBoxEl = document.createElement("div");
    selectionBoxEl.className = "sts-selection-box";
    selectionBoxEl.style.display = "none";

    dimBadgeEl = document.createElement("div");
    dimBadgeEl.className = "sts-dim-badge";
    dimBadgeEl.textContent = "0 x 0 px";
    selectionBoxEl.appendChild(dimBadgeEl);

    overlayEl.appendChild(selectionBoxEl);
    (document.body || document.documentElement).appendChild(overlayEl);

    // Event listeners
    topBannerEl.querySelector("#sts-top-cancel").addEventListener("click", cancelSnipping);
    overlayEl.addEventListener("mousedown", onMouseDown);
    window.addEventListener("mousemove", onMouseMove);
    window.addEventListener("mouseup", onMouseUp);
    window.addEventListener("keydown", onKeyDown);
  }

  function cancelSnipping() {
    isSnippingActive = false;
    isDragging = false;
    if (overlayEl && overlayEl.parentElement) {
      overlayEl.parentElement.removeChild(overlayEl);
    }
    overlayEl = null;
    selectionBoxEl = null;
    clearHighlights();
    removeHud();
    window.removeEventListener("mousemove", onMouseMove);
    window.removeEventListener("mouseup", onMouseUp);
    window.removeEventListener("keydown", onKeyDown);
  }

  function onKeyDown(e) {
    if (e.key === "Escape") {
      cancelSnipping();
    }
  }

  function onMouseDown(e) {
    if (e.button !== 0) return;
    if (floatingHudEl && floatingHudEl.contains(e.target)) return;
    if (topBannerEl && topBannerEl.contains(e.target)) return;

    isDragging = true;
    startX = e.clientX;
    startY = e.clientY;

    clearHighlights();
    removeHud();

    if (laserXEl) laserXEl.style.display = "none";
    if (laserYEl) laserYEl.style.display = "none";
    if (reticleEl) reticleEl.style.display = "none";

    updateBox(startX, startY, 0, 0);
    selectionBoxEl.style.display = "block";
  }

  function onMouseMove(e) {
    const currentX = e.clientX;
    const currentY = e.clientY;

    if (!isDragging) {
      if (laserXEl) {
        laserXEl.style.display = "block";
        laserXEl.style.top = currentY + "px";
      }
      if (laserYEl) {
        laserYEl.style.display = "block";
        laserYEl.style.left = currentX + "px";
      }
      if (reticleEl) {
        reticleEl.style.display = "flex";
        reticleEl.style.left = currentX + "px";
        reticleEl.style.top = currentY + "px";
        if (reticleCoordsEl) {
          reticleCoordsEl.textContent = Math.round(currentX) + "px, " + Math.round(currentY) + "px";
        }
      }
      return;
    }

    const left = Math.min(startX, currentX);
    const top = Math.min(startY, currentY);
    const width = Math.abs(currentX - startX);
    const height = Math.abs(currentY - startY);

    updateBox(left, top, width, height);
  }

  function updateBox(left, top, width, height) {
    selectionBoxEl.style.left = left + "px";
    selectionBoxEl.style.top = top + "px";
    selectionBoxEl.style.width = width + "px";
    selectionBoxEl.style.height = height + "px";

    dimBadgeEl.textContent = Math.round(width) + " x " + Math.round(height) + " px";

    const cutout = svgBackdropEl.querySelector("#sts-cutout");
    if (cutout) {
      cutout.setAttribute("x", left);
      cutout.setAttribute("y", top);
      cutout.setAttribute("width", width);
      cutout.setAttribute("height", height);
    }
  }

  function getFormattedByMode(extraction, mode) {
    if (mode === "markdown") return extraction.markdown;
    if (mode === "singleLine") return extraction.singleLine;
    return extraction.text;
  }

  function onMouseUp(e) {
    if (!isDragging) return;
    isDragging = false;

    if (laserXEl) laserXEl.style.display = "block";
    if (laserYEl) laserYEl.style.display = "block";
    if (reticleEl) reticleEl.style.display = "flex";

    const endX = e.clientX;
    const endY = e.clientY;

    const rect = {
      left: Math.min(startX, endX),
      top: Math.min(startY, endY),
      right: Math.max(startX, endX),
      bottom: Math.max(startY, endY),
      width: Math.abs(endX - startX),
      height: Math.abs(endY - startY)
    };

    if (rect.width < 12 || rect.height < 12) {
      selectionBoxEl.style.display = "none";
      return;
    }

    currentExtraction = extractDomText(rect);

    if (!currentExtraction.text.trim()) {
      showToast("Brak tekstu w zaznaczonym obszarze.");
      return;
    }

    renderHighlights(currentExtraction.rects);

    if (userSettings.autoCopy) {
      const formatted = getFormattedByMode(currentExtraction, userSettings.format);
      copyToClipboard(formatted);
      if (userSettings.soundEnabled) playChime();
      showToast(`Skopiowano ${formatted.length} znaków (${currentExtraction.wordCount} słów)!`);
    }

    showHud(rect);
  }

  function extractDomText(targetRect) {
    const walker = document.createTreeWalker(
      document.body,
      NodeFilter.SHOW_TEXT,
      {
        acceptNode(node) {
          const parent = node.parentElement;
          if (!parent) return NodeFilter.FILTER_REJECT;
          if (
            parent.id === "screen-text-snip-overlay" ||
            parent.closest("#screen-text-snip-overlay") ||
            parent.tagName === "SCRIPT" ||
            parent.tagName === "STYLE" ||
            parent.tagName === "NOSCRIPT"
          ) {
            return NodeFilter.FILTER_REJECT;
          }
          const style = window.getComputedStyle(parent);
          if (style.display === "none" || style.visibility === "hidden" || parseFloat(style.opacity || "1") < 0.1) {
            return NodeFilter.FILTER_REJECT;
          }
          if (!node.textContent.trim()) return NodeFilter.FILTER_REJECT;
          return NodeFilter.FILTER_ACCEPT;
        }
      }
    );

    const items = [];
    const matchedRects = [];
    let node = walker.nextNode();

    while (node) {
      const range = document.createRange();
      range.selectNodeContents(node);
      const clientRects = range.getClientRects();

      for (let i = 0; i < clientRects.length; i++) {
        const r = clientRects[i];
        if (r.width === 0 || r.height === 0) continue;

        const intersects = !(
          r.left > targetRect.right ||
          r.right < targetRect.left ||
          r.top > targetRect.bottom ||
          r.bottom < targetRect.top
        );

        if (intersects) {
          const overlapX = Math.max(0, Math.min(targetRect.right, r.right) - Math.max(targetRect.left, r.left));
          const overlapY = Math.max(0, Math.min(targetRect.bottom, r.bottom) - Math.max(targetRect.top, r.top));
          const overlapArea = overlapX * overlapY;

          if (overlapArea > 20) {
            const txt = node.textContent.trim();
            if (txt) {
              const parentTag = node.parentElement.tagName.toUpperCase();
              items.push({
                text: txt,
                rect: r,
                isBlock: ["P", "DIV", "H1", "H2", "H3", "H4", "LI", "TD", "TR"].includes(parentTag),
                isTableCell: parentTag === "TD" || parentTag === "TH",
                isHeading: /^H[1-6]$/.test(parentTag),
                isListItem: parentTag === "LI"
              });
              matchedRects.push(r);
            }
          }
        }
      }
      node = walker.nextNode();
    }

    items.sort((a, b) => {
      const yDiff = Math.abs(a.rect.top - b.rect.top);
      if (yDiff <= 8) return a.rect.left - b.rect.left;
      return a.rect.top - b.rect.top;
    });

    const lines = [];
    let curLine = [];
    let curY = -1;

    for (const item of items) {
      if (curLine.length === 0) {
        curLine.push(item);
        curY = item.rect.top;
      } else {
        if (Math.abs(item.rect.top - curY) <= 8) {
          curLine.push(item);
        } else {
          lines.push(curLine);
          curLine = [item];
          curY = item.rect.top;
        }
      }
    }
    if (curLine.length > 0) lines.push(curLine);

    const textLines = lines.map((l) => l.map((f) => f.text).join(" "));
    const cleanText = textLines.join("\n");
    const markdownLines = lines
      .map((l) => {
        const f = l[0];
        const joined = l.map((x) => x.text).join(" ");
        if (f.isHeading) return "# " + joined;
        if (f.isListItem) return "- " + joined;
        if (f.isTableCell) return "| " + l.map((x) => x.text).join(" | ") + " |";
        return joined;
      })
      .join("\n");

    const singleLine = textLines.join(" ").replace(/\s+/g, " ").trim();

    return {
      text: cleanText,
      markdown: markdownLines,
      singleLine: singleLine,
      charCount: cleanText.length,
      wordCount: cleanText.trim() ? cleanText.trim().split(/\s+/).length : 0,
      rects: matchedRects
    };
  }

  function renderHighlights(rects) {
    clearHighlights();
    for (const r of rects) {
      const el = document.createElement("div");
      el.className = "sts-highlight-rect";
      el.style.left = r.left + "px";
      el.style.top = r.top + "px";
      el.style.width = r.width + "px";
      el.style.height = r.height + "px";
      document.body.appendChild(el);
      highlightEls.push(el);
    }
  }

  function clearHighlights() {
    for (const el of highlightEls) {
      if (el.parentElement) el.parentElement.removeChild(el);
    }
    highlightEls = [];
  }

  function removeHud() {
    if (floatingHudEl && floatingHudEl.parentElement) {
      floatingHudEl.parentElement.removeChild(floatingHudEl);
    }
    floatingHudEl = null;
  }

  function showHud(targetRect) {
    removeHud();
    floatingHudEl = document.createElement("div");
    floatingHudEl.className = "sts-floating-hud";

    let top = targetRect.bottom + 10;
    if (top + 50 > window.innerHeight) {
      top = Math.max(10, targetRect.top - 52);
    }
    const left = Math.max(10, Math.min(window.innerWidth - 320, targetRect.left));

    floatingHudEl.style.top = top + "px";
    floatingHudEl.style.left = left + "px";

    floatingHudEl.innerHTML = `
      <span style="font-weight: 600; color: #a5b4fc;">${currentExtraction.charCount} znaków</span>
      <span style="color: #64748b;">·</span>
      <select class="sts-hud-select" id="sts-format-select">
        <option value="clean" ${userSettings.format === "clean" ? "selected" : ""}>Zwykły tekst</option>
        <option value="markdown" ${userSettings.format === "markdown" ? "selected" : ""}>Markdown</option>
        <option value="singleLine" ${userSettings.format === "singleLine" ? "selected" : ""}>Jedna linia</option>
      </select>
      <button class="sts-hud-btn sts-hud-btn-primary" id="sts-copy-btn">
        <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><rect width="14" height="14" x="8" y="8" rx="2" ry="2"/><path d="M4 16c-1.1 0-2-.9-2-2V4c0-1.1.9-2 2-2h10c1.1 0 2 .9 2 2"/></svg>
        Kopiuj
      </button>
      <button class="sts-hud-btn" id="sts-done-btn">Gotowe (Esc)</button>
    `;

    document.body.appendChild(floatingHudEl);

    const select = floatingHudEl.querySelector("#sts-format-select");
    const copyBtn = floatingHudEl.querySelector("#sts-copy-btn");
    const doneBtn = floatingHudEl.querySelector("#sts-done-btn");

    copyBtn.addEventListener("click", () => {
      const text = getFormattedByMode(currentExtraction, select.value);
      copyToClipboard(text);
      if (userSettings.soundEnabled) playChime();
      showToast("Skopiowano do schowka!");
      copyBtn.textContent = "Skopiowano!";
      setTimeout(() => {
        if (copyBtn) {
          copyBtn.innerHTML = `<svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><rect width="14" height="14" x="8" y="8" rx="2" ry="2"/><path d="M4 16c-1.1 0-2-.9-2-2V4c0-1.1.9-2 2-2h10c1.1 0 2 .9 2 2"/></svg> Kopiuj`;
        }
      }, 1500);
    });

    doneBtn.addEventListener("click", () => {
      cancelSnipping();
    });
  }

  function copyToClipboard(text) {
    if (navigator.clipboard && navigator.clipboard.writeText) {
      navigator.clipboard.writeText(text).catch(() => fallbackCopy(text));
    } else {
      fallbackCopy(text);
    }

    if (typeof chrome !== "undefined" && chrome.runtime && chrome.runtime.sendMessage) {
      chrome.runtime.sendMessage({
        action: "SAVE_SNIPPET",
        snippet: {
          id: Date.now().toString(),
          text: text.slice(0, 500),
          fullText: text,
          date: new Date().toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" }),
          charCount: text.length,
          wordCount: text.trim().split(/\s+/).length
        }
      });
    }
  }

  function fallbackCopy(text) {
    const ta = document.createElement("textarea");
    ta.value = text;
    ta.style.position = "fixed";
    ta.style.opacity = "0";
    document.body.appendChild(ta);
    ta.focus();
    ta.select();
    document.execCommand("copy");
    document.body.removeChild(ta);
  }

  function playChime() {
    try {
      const AudioCtx = window.AudioContext || window.webkitAudioContext;
      if (!AudioCtx) return;
      const ctx = new AudioCtx();
      const osc = ctx.createOscillator();
      const gain = ctx.createGain();
      osc.type = "sine";
      const now = ctx.currentTime;
      osc.frequency.setValueAtTime(1318.51, now);
      osc.frequency.exponentialRampToValueAtTime(1760.0, now + 0.08);
      gain.gain.setValueAtTime(0.001, now);
      gain.gain.linearRampToValueAtTime(0.08, now + 0.03);
      gain.gain.exponentialRampToValueAtTime(0.0001, now + 0.22);
      osc.connect(gain);
      gain.connect(ctx.destination);
      osc.start(now);
      osc.stop(now + 0.25);
    } catch (_e) {}
  }

  function showToast(msg) {
    const existing = document.querySelector(".sts-toast");
    if (existing && existing.parentElement) existing.parentElement.removeChild(existing);

    const toast = document.createElement("div");
    toast.className = "sts-toast";
    toast.innerHTML = `<svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="#818cf8" stroke-width="2"><circle cx="12" cy="12" r="10"/><path d="m9 12 2 2 4-4"/></svg> <span>${msg}</span>`;
    document.body.appendChild(toast);
    setTimeout(() => {
      if (toast.parentElement) toast.parentElement.removeChild(toast);
    }, 2800);
  }
})();
