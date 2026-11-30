/* Separ stand-in for Google Analytics (ga) */
(function () {
  var noop = function () {};
  var ga = function () {
    var a = arguments, last = a[a.length - 1];
    if (last && typeof last === 'object' && typeof last.hitCallback === 'function') { try { last.hitCallback(); } catch (e) {} }
    if (a[0] === 'send' && typeof a[a.length - 1] === 'function') { try { a[a.length - 1](); } catch (e) {} }
  };
  ga.create = function () { return { get: noop, set: noop, send: noop }; };
  ga.getByName = function () { return null; };
  ga.getAll = function () { return []; };
  ga.remove = noop; ga.loaded = true;
  var q = window.ga && window.ga.q;
  window[window.GoogleAnalyticsObject || 'ga'] = ga;
  window.ga = ga;
  (q || []).forEach(function (args) { try { ga.apply(null, args); } catch (e) {} });
})();
