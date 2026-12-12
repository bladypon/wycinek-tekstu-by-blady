// Popup script — instant first-click activation directly on active tab
document.addEventListener("DOMContentLoaded", () => {
  const startBtn = document.getElementById("start-snip-btn");
  const errorBox = document.getElementById("popup-error");
  const autoCopyToggle = document.getElementById("auto-copy-toggle");
  const soundToggle = document.getElementById("sound-toggle");
  const formatSelect = document.getElementById("format-select");
  const historyList = document.getElementById("history-list");
  const clearHistoryBtn = document.getElementById("clear-history-btn");

  // Pre-query the active tab immediately when popup opens so click has 0ms tab-lookup delay
  const activeTabPromise = chrome.tabs.query({ active: true, currentWindow: true });
  let isStarting = false;

  chrome.storage.local.get(["autoCopy", "soundEnabled", "format", "history"], (res) => {
    if (res.autoCopy !== undefined) autoCopyToggle.checked = res.autoCopy;
    if (res.soundEnabled !== undefined) soundToggle.checked = res.soundEnabled;
    if (res.format) formatSelect.value = res.format;
    renderHistory(res.history || []);
  });

  autoCopyToggle.addEventListener("change", () => {
    chrome.storage.local.set({ autoCopy: autoCopyToggle.checked });
  });

  soundToggle.addEventListener("change", () => {
    chrome.storage.local.set({ soundEnabled: soundToggle.checked });
  });

  formatSelect.addEventListener("change", () => {
    chrome.storage.local.set({ format: formatSelect.value });
  });

  startBtn.addEventListener("click", async () => {
    if (isStarting) return;
    isStarting = true;
    startBtn.disabled = true;
    hideError();

    try {
      let [tab] = await activeTabPromise;
      if (!tab || !tab.id) {
        [tab] = await chrome.tabs.query({ active: true, currentWindow: true });
      }

      if (!tab || !tab.id) {
        showError("Nie znaleziono aktywnej karty przeglądarki.");
        return;
      }

      if (isRestrictedUrl(tab.url)) {
        showError("Chrome blokuje wycinanie tekstu na stronach systemowych (chrome://) oraz w Chrome Web Store.");
        return;
      }

      // Send directly to content script in active tab (bypasses dormant SW wakeup!)
      // and wait for confirmation BEFORE closing popup so the message is never dropped.
      try {
        await chrome.tabs.sendMessage(tab.id, { action: "ACTIVATE_SNIPPER" });
      } catch (_err) {
        // Content script wasn't injected yet (e.g. tab opened before install or still loading):
        // Inject CSS & JS in parallel for minimal latency, then activate immediately.
        await Promise.all([
          chrome.scripting.insertCSS({
            target: { tabId: tab.id },
            files: ["content.css"]
          }),
          chrome.scripting.executeScript({
            target: { tabId: tab.id },
            files: ["content.js"]
          })
        ]);

        await chrome.tabs.sendMessage(tab.id, { action: "ACTIVATE_SNIPPER" });
      }

      window.close();
    } catch (err) {
      console.warn("Nie można uruchomić wycinaka na tej karcie:", err);
      showError("Nie można uruchomić wycinaka na tej stronie. Odśwież kartę i spróbuj ponownie.");
    } finally {
      isStarting = false;
      startBtn.disabled = false;
    }
  });

  clearHistoryBtn.addEventListener("click", () => {
    chrome.storage.local.set({ history: [] }, () => {
      renderHistory([]);
    });
  });

  function isRestrictedUrl(url) {
    if (!url) return false;
    return (
      url.startsWith("chrome://") ||
      url.startsWith("chrome-extension://") ||
      url.startsWith("edge://") ||
      url.startsWith("about:") ||
      url.startsWith("devtools://") ||
      url.startsWith("view-source:") ||
      url.startsWith("https://chrome.google.com/webstore") ||
      url.startsWith("https://chromewebstore.google.com")
    );
  }

  function showError(msg) {
    if (!errorBox) return;
    errorBox.textContent = msg;
    errorBox.hidden = false;
  }

  function hideError() {
    if (!errorBox) return;
    errorBox.hidden = true;
    errorBox.textContent = "";
  }

  function renderHistory(items) {
    historyList.innerHTML = "";
    if (!items || items.length === 0) {
      historyList.innerHTML = '<div class="empty-history">Brak historii wycinków. Użyj Alt+S!</div>';
      return;
    }

    items.forEach((item) => {
      const row = document.createElement("div");
      row.className = "history-item";
      row.title = "Kliknij, aby skopiować ponownie";
      row.innerHTML = `
        <div class="history-snippet-text">${escapeHtml(item.text)}</div>
        <div class="history-meta">
          <span>${item.charCount} znaków</span>
          <span>${item.date || ""}</span>
        </div>
      `;

      row.addEventListener("click", () => {
        navigator.clipboard.writeText(item.fullText || item.text);
        row.style.background = "#312e81";
        setTimeout(() => {
          row.style.background = "";
        }, 800);
      });

      historyList.appendChild(row);
    });
  }

  function escapeHtml(str) {
    return (str || "")
      .replace(/&/g, "&amp;")
      .replace(/</g, "&lt;")
      .replace(/>/g, "&gt;");
  }
});
