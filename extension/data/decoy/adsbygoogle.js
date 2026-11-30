/* Separ stand-in for adsbygoogle.js: pages think AdSense loaded, nothing is shown */
(function () {
  var a = window.adsbygoogle = window.adsbygoogle || [];
  a.loaded = true;
  a.push = function () {};
  var p = window.google_ad_client;
})();
