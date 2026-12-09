async function verifyReturnPayment() {
  const params = new URLSearchParams(location.search);
  const sessionId = params.get("session_id");
  const saved = loadSavedResult();

  // 1. 通常の再訪・リロード時（session_id なし）
  if (!sessionId) {
    if (saved && isResultUnlocked(saved)) {
      currentResult = saved;
      syncUnlockUi(saved);
      await openArtStudio({ scroll: false });
      setStatus("Restored your unlocked artwork on this browser.");
    }
    return;
  }

  // 2. Stripe 決済後の戻り時（session_id あり）
  if (!saved) {
    setStatus("Payment returned, but no saved name was found in this browser. Please generate your name again or contact yg.aicompany@proton.me with your Stripe receipt.");
    return;
  }

  setStatus("Confirming your payment securely…");
  try {
    const purchaseRef = storageGet(PURCHASE_KEY);
    if (!purchaseRef) {
      throw new Error("Missing purchase reference in this browser. Please contact yg.aicompany@proton.me with your receipt.");
    }

    const verifyUrl = `${WORKER_API_BASE}/api/verify-session?session_id=${encodeURIComponent(sessionId)}&purchase_ref=${encodeURIComponent(purchaseRef)}`;
    const response = await fetch(verifyUrl);
    const data = await response.json();

    if (!response.ok || data.paid !== true) {
      throw new Error(data.error || `Verification failed (status ${response.status}).`);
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
