// x.com / twitter.com ad filter.
// Promoted posts come from X itself and look like normal posts, only
// marked with a small "Ad" label. This script finds that label and hides
// the whole post. It is only registered while the ad blocker is on.

(() => {
  // Label texts X uses for promoted posts (different languages)
  const AD_LABELS = new Set(['Ad', 'Ads', 'Promoted', 'Anzeige', 'Gesponsert', 'Werbung', 'تبلیغ', 'تبلیغات']);

  // whitespace, zero-width and other invisible characters
  const INVISIBLE = /[\s\u00AD\u034F\u061C\u115F\u1160\u17B4\u17B5\u180E\u200B-\u200F\u202A-\u202E\u2060-\u206F\u3164\uFE00-\uFE0F\uFEFF\uFFA0]/g;

  function isAd(article) {
    // X wraps a promoted post in a tracking element (a video INSIDE a normal post
    // carries the same mark, but there the mark sits inside the post, not around it)
    if (article.closest('[data-testid="placementTracking"]')) return true;
    // The label is a small piece of text of its own. X keeps changing the element
    // it sits in and may split it into letters or mix in invisible characters, so
    // every small element is checked by its cleaned text - except the post text,
    // the author's name and quoted posts, where the word may appear normally.
    for (const el of article.querySelectorAll('span, div, a, p')) {
      const raw = el.textContent;
      if (raw.length > 40) continue;
      const text = raw.replace(INVISIBLE, '');
      if (!AD_LABELS.has(text)) continue;
      // Only areas INSIDE the post count: in X's newer layout the whole post sits
      // in a link element, which must not be mistaken for a quoted post.
      const area = el.closest('[data-testid="tweetText"], [data-testid="User-Name"], [role="link"], article');
      if (area && area !== article && article.contains(area)) continue;
      return true;
    }
    return false;
  }

  function hideAds() {
    // Posts are checked again on every change, because X fills them in step by step
    for (const article of document.querySelectorAll('article')) {
      if (isAd(article)) {
        // older layout: a cell per post; newer layout: a list item per post
        const cell = article.closest('[data-testid="cellInnerDiv"]') || article.closest('li') || article;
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
