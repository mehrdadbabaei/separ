// x.com / twitter.com: removes promoted posts from the DATA of the timeline.
// Runs in the page itself (world: MAIN) at document_start, like youtube.js.
//
// X keeps renaming where the ad mark sits in its data and how the "Ad" label is
// drawn, so fixed paths and label texts stop working (also in the filter lists).
// This script does not depend on either:
//  1. every list of timeline entries in the data X loads is checked, entries that
//     carry an ad mark ANYWHERE inside are taken out before X sees them
//  2. as a safety net the posts on screen are checked the same way: each one still
//     knows the data it was built from, and a post built from ad data is hidden

(() => {
  // Names X has used for the ad mark of an entry
  const AD_KEY = /^(promoted_?metadata|promotedMetadata|ad_?metadata_?container|adMetadataContainer|promotion|promoted_?content|promotedContent|advertiser_?results?|adEntity|ad_?impression_?id|impression_?id_?str)$/i;
  // Entry ids of promoted posts ("promoted-tweet-123-...", "promotedTweet-...")
  const AD_ID = /promoted/i;
  // Lists that hold separate entries: an ad inside one of them must not make the
  // whole group around it count as an ad
  const LIST_KEY = /^(entries|items|moduleItems|instructions)$/;

  const filled = v => v !== null && v !== undefined && v !== false && v !== '';

  // Does this object carry an ad mark? Lists of other entries are not looked into.
  function hasAdMark(node, depth = 0) {
    if (!node || typeof node !== 'object' || depth > 9) return false;
    if (Array.isArray(node)) return false;
    for (const key in node) {
      let value;
      try { value = node[key]; } catch { continue; }
      if (AD_KEY.test(key) && filled(value)) return true;
      if (value && typeof value === 'object' && !LIST_KEY.test(key) && hasAdMark(value, depth + 1)) return true;
    }
    return false;
  }

  const isAdEntry = entry => {
    if (!entry || typeof entry !== 'object' || Array.isArray(entry)) return false;
    const id = entry.entryId || entry.entry_id || entry.id;
    if (typeof id === 'string' && AD_ID.test(id)) return true;
    // only things shaped like a timeline entry (so unrelated data is never touched)
    if (!('content' in entry) && !('item' in entry) && !('itemContent' in entry)) return false;
    return hasAdMark(entry);
  };

  // Walks through the data and removes ad entries from every list
  function prune(node, depth = 0) {
    if (!node || typeof node !== 'object' || depth > 40) return;
    if (Array.isArray(node)) {
      for (let i = node.length - 1; i >= 0; i--) {
        if (isAdEntry(node[i])) node.splice(i, 1);
        else prune(node[i], depth + 1);
      }
      return;
    }
    for (const key in node) prune(node[key], depth + 1);
  }

  const clean = data => {
    try { if (data && typeof data === 'object') prune(data); } catch { /* never break X */ }
    return data;
  };

  // A Proxy keeps the original name and "[native code]" text of the function
  const wrap = (target, handler) => new Proxy(target, { apply: handler });
  const worthChecking = text => typeof text === 'string' && text.length > 200 && /promot|ad_?metadata|advertiser/i.test(text);

  JSON.parse = wrap(JSON.parse, (orig, thisArg, args) => {
    const result = Reflect.apply(orig, thisArg, args);
    return worthChecking(args[0]) ? clean(result) : result;
  });
  Response.prototype.json = wrap(Response.prototype.json, (orig, thisArg, args) =>
    Reflect.apply(orig, thisArg, args).then(clean));

  // ----- safety net: posts on screen -----
  // X builds the page with React; each post element links to the data it shows.
  const checked = new WeakMap(); // data object -> is it an ad?
  const adData = value => {
    if (!value || typeof value !== 'object') return false;
    if (checked.has(value)) return checked.get(value);
    let ad = false;
    try {
      // "__id": the record name in X's newer layout, which carries the entry id
      ad = [value.entryId, value.entry_id, value.__id].some(id => typeof id === 'string' && AD_ID.test(id)) || hasAdMark(value);
    } catch { /* ignore */ }
    checked.set(value, ad);
    return ad;
  };

  // "post": the element of one post, "box": the outermost element that belongs to it alone
  function builtFromAd(post, box) {
    const key = Object.keys(post).find(k => k.startsWith('__reactFiber$'));
    let fiber = key && post[key];
    for (let i = 0; fiber && i < 18; i++, fiber = fiber.return) {
      // further up the data belongs to the whole timeline, not to this post
      const el = fiber.stateNode;
      if (el instanceof Element && el !== box && el.contains(box)) break;
      const props = fiber.memoizedProps;
      if (!props || typeof props !== 'object') continue;
      for (const name in props) {
        if (name === 'children') continue;
        let value;
        try { value = props[name]; } catch { continue; }
        if (typeof value === 'string') { if (/^promoted[-_A-Z]/.test(value) && /id$/i.test(name)) return true; continue; }
        if (value && typeof value === 'object' && !Array.isArray(value) && !(value instanceof Node) && adData(value)) return true;
      }
    }
    return false;
  }

  function hideAds() {
    // older layout: a cell per post; newer layout: an article inside a list item
    for (const post of document.querySelectorAll('[data-testid="cellInnerDiv"], article')) {
      const box = post.closest('[data-testid="cellInnerDiv"]') || post.closest('li') || post;
      if (box.style.display === 'none') continue;
      let ad = false;
      try { ad = builtFromAd(post, box); } catch { /* ignore */ }
      if (ad) box.style.setProperty('display', 'none', 'important');
    }
  }

  let scheduled = false;
  const start = () => {
    new MutationObserver(() => {
      if (scheduled) return;
      scheduled = true;
      setTimeout(() => { scheduled = false; hideAds(); }, 250);
    }).observe(document.documentElement, { childList: true, subtree: true });
  };
  if (document.documentElement) start(); else document.addEventListener('readystatechange', start, { once: true });
})();
