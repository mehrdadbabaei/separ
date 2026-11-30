/* Separ stand-in for Amazon apstag */
(function () {
  var noop = function () {};
  window.apstag = { init: noop, fetchBids: function (c, cb) { if (typeof cb === 'function') { try { cb([]); } catch (e) {} } },
    setDisplayBids: noop, targetingKeys: function () { return []; }, _Q: [] };
})();
