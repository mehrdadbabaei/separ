/* Separ stand-in for Google Publisher Tag (googletag) */
(function () {
  var noop = function () {};
  var self = function () { return this; };
  var slot = { addService: self, defineSizeMapping: self, setTargeting: self, setCollapseEmptyDiv: self,
    getSlotElementId: function () { return ''; }, getAdUnitPath: function () { return ''; }, clearTargeting: self,
    getTargeting: function () { return []; }, getTargetingKeys: function () { return []; }, setClickUrl: self,
    setForceSafeFrame: self, setSafeFrameConfig: self, getResponseInformation: function () { return null; },
    setConfig: self, getConfig: function () { return {}; } };
  var pubads = { addEventListener: self, removeEventListener: self, enableSingleRequest: self, enableAsyncRendering: self,
    collapseEmptyDivs: self, disableInitialLoad: self, enableLazyLoad: self, setTargeting: self, clearTargeting: self,
    refresh: noop, clear: noop, display: noop, setCentering: self, setPrivacySettings: self, getSlots: function () { return []; },
    setRequestNonPersonalizedAds: self, updateCorrelator: self, set: self, get: function () { return null; },
    getTargeting: function () { return []; }, getTargetingKeys: function () { return []; }, setLocation: self, setPublisherProvidedId: self };
  var gt = window.googletag || {};
  var cmd = gt.cmd || [];
  gt.apiReady = true; gt.pubadsReady = true;
  gt.pubads = function () { return pubads; };
  gt.defineSlot = function () { return slot; };
  gt.defineOutOfPageSlot = function () { return slot; };
  gt.destroySlots = noop; gt.display = noop; gt.enableServices = noop; gt.disablePublisherConsole = noop;
  gt.companionAds = function () { return { setRefreshUnfilledSlots: noop }; };
  gt.content = function () { return { setContent: noop }; };
  gt.sizeMapping = function () { return { addSize: function () { return this; }, build: function () { return []; } }; };
  gt.setConfig = noop; gt.getConfig = function () { return {}; };
  gt.cmd = { push: function (f) { try { f(); } catch (e) {} return 1; } };
  window.googletag = gt;
  cmd.forEach(function (f) { try { f(); } catch (e) {} });
})();
