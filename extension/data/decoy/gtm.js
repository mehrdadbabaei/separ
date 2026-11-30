/* Separ stand-in for Google Tag Manager */
(function () {
  var dl = window.dataLayer = window.dataLayer || [];
  var push = function () {
    for (var i = 0; i < arguments.length; i++) {
      var o = arguments[i];
      if (o && typeof o.eventCallback === 'function') { try { setTimeout(o.eventCallback, 1); } catch (e) {} }
    }
    return Array.prototype.push.apply(dl, arguments);
  };
  dl.push = push;
  dl.slice().forEach(function (o) { if (o && typeof o.eventCallback === 'function') { try { setTimeout(o.eventCallback, 1); } catch (e) {} } });
  window.google_tag_manager = window.google_tag_manager || {};
})();
