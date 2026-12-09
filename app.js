async function verifyReturnPayment() {
  const params = new URLSearchParams(location.search);
  const sessionId = params.get("session_id");
  const saved = loadSavedResult();

  // 1. 通常の再訪・リロード時（URLに session_id がない場合）
  if (!sessionId) {
    if (saved && isResultUnlocked(saved)) {
      currentResult = saved;
      syncUnlockUi(saved);
      await openArtStudio({ scroll: false });
      setStatus("Restored your unlocked artwork on this browser.");
    }
    return;
  }

  // 2. Stripe決済後の戻り時（URLに session_id がある場合）
  if (!saved) {
    setStatus("Your saved name was not found on this device. Please create it again or contact yg.aicompany@proton.me with your Stripe receipt.");
    return;
  }

  setStatus("Confirming your payment securely…");
  try {
    const purchaseRef = storageGet(PURCHASE_KEY);
    if (!purchaseRef) {
      throw new Error("This purchase cannot be matched to the browser that started it. Please contact yg.aicompany@proton.me with your receipt.");
    }
    const response = await fetch(
      `${WORKER_API_BASE}/api/verify-session?session_id=${encodeURIComponent(sessionId)}&purchase_ref=${encodeURIComponent(purchaseRef)}`
    );
    const data = await response.json();
    if (!response.ok || data.paid !== true) {
      throw new Error(data.error || "Payment could not be verified.");
    }

    saveUnlockRecord(sessionId, purchaseRef, saved);
    history.replaceState({}, "", location.pathname + location.hash);
    syncUnlockUi(saved);
    await openArtStudio({ scroll: true });
    setStatus("");
  } catch (error) {
    setStatus(error.message || "Payment verification failed. Please contact yg.aicompany@proton.me with your Stripe receipt.");
  }
}

(async function init() {
  ensureStyleControls();
  ensureReopenArtButton();
  const saved = loadSavedResult();
  if (saved) {
    renderResult(saved);
  }
  await verifyReturnPayment();
})();
