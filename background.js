// Background Service Worker for Wycinek Tekstu Chrome Extension
chrome.runtime.onInstalled.addListener(() => {
  chrome.contextMenus.create({
    id: "snip-screen-text",
    title: "Zaznacz wycinek tekstu (Alt+S)",
    contexts: ["all"]
  });

  chrome.storage.local.get(["autoCopy", "format", "soundEnabled", "history"], (result) => {
    if (result.autoCopy === undefined) {
      chrome.storage.local.set({
        autoCopy: true,
        format: "clean",
        soundEnabled: true,
        history: []
      });
    }
  });
});

chrome.commands.onCommand.addListener(async (command) => {
  if (command === "toggle-text-snip") {
    const [tab] = await chrome.tabs.query({ active: true, lastFocusedWindow: true });
    if (tab && tab.id) {
      await triggerSnippingInTab(tab.id);
    }
  }
});

chrome.contextMenus.onClicked.addListener(async (info, tab) => {
  if (info.menuItemId === "snip-screen-text" && tab && tab.id) {
    await triggerSnippingInTab(tab.id);
  }
});

chrome.runtime.onMessage.addListener((message, _sender, sendResponse) => {
  if (message.action === "START_SNIP") {
    chrome.tabs
      .query({ active: true, lastFocusedWindow: true })
      .then(async ([tab]) => {
        if (tab && tab.id) {
          const ok = await triggerSnippingInTab(tab.id);
          sendResponse({ success: ok });
        } else {
          sendResponse({ success: false });
        }
      })
      .catch(() => sendResponse({ success: false }));
    return true;
  }

  if (message.action === "SAVE_SNIPPET") {
    chrome.storage.local.get({ history: [] }, (res) => {
      const history = [message.snippet, ...res.history].slice(0, 50);
      chrome.storage.local.set({ history });
    });
  }
});

async function triggerSnippingInTab(tabId) {
  try {
    await chrome.tabs.sendMessage(tabId, { action: "ACTIVATE_SNIPPER" });
    return true;
  } catch (_err) {
    try {
      await Promise.all([
        chrome.scripting.insertCSS({
          target: { tabId },
          files: ["content.css"]
        }),
        chrome.scripting.executeScript({
          target: { tabId },
          files: ["content.js"]
        })
      ]);
      await chrome.tabs.sendMessage(tabId, { action: "ACTIVATE_SNIPPER" });
      return true;
    } catch (err) {
      console.warn("Nie można uruchomić wycinaka na tej karcie:", err);
      return false;
    }
  }
}
