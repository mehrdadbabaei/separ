/* Separ stand-in for BlockAdBlock / FuckAdBlock: always "no ad blocker" */
(function () {
  var Fake = function () {};
  Fake.prototype.check = function () { this._notDetected && this._notDetected.forEach(function (f) { try { f(); } catch (e) {} }); return false; };
  Fake.prototype.emitEvent = function () { return this; };
  Fake.prototype.clearEvent = function () {};
  Fake.prototype.on = function (detected, fn) { if (!detected) { (this._notDetected = this._notDetected || []).push(fn); try { fn(); } catch (e) {} } return this; };
  Fake.prototype.onDetected = function () { return this; };
  Fake.prototype.onNotDetected = function (fn) { try { fn(); } catch (e) {} return this; };
  Fake.prototype.setOption = function () { return this; };
  window.BlockAdBlock = window.FuckAdBlock = window.SniffAdBlock = Fake;
  window.blockAdBlock = window.fuckAdBlock = window.sniffAdBlock = new Fake();
})();
