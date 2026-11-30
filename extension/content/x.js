// x.com / twitter.com ad filter.
// Promoted posts come from X itself and look like normal posts, only
// marked with a small "Ad" label. This script finds that label and hides
// the whole post. It is only registered while the ad blocker is on.

(() => {
  // Label texts X uses for promoted posts (different languages)
  const AD_LABELS = new Set(['Ad', 'Ads', 'Promoted', 'Anzeige', 'Gesponsert', 'Werbung', 'تبلیغ', 'تبلیغات']);

  function isAd(article) {
    for (const span of article.querySelectorAll('span')) {
      // Skip the post text itself, so posts that just contain the word are kept
      if (span.closest('[data-testid="tweetText"]')) continue;
      if (span.children.length === 0 && AD_LABELS.has(span.textContent.trim())) return true;
    }
    return false;
  }

  function hideAds() {
    // Posts are checked again on every change, because X fills them in step by step
    for (const article of document.querySelectorAll('article')) {
      if (isAd(article)) {
        const cell = article.closest('[data-testid="cellInnerDiv"]') || article;
        cell.style.setProperty('display', 'none', 'important');
      }
    }
  }

  let scheduled = false;
  const observer = new MutationObserver(() => {
    if (scheduled) return;
    scheduled = true;
    requestAnimationFrame(() => { scheduled = false; hideAds(); });
  });

  hideAds();
  observer.observe(document.documentElement || document, { childList: true, subtree: true });
})();
