// Runs before the app, in plain old JavaScript, so that a phone with an old Chrome still gets
// either a working app or a clear message, never a page stuck on "Opening".
(function () {
  if (!Element.prototype.replaceChildren) { // Chrome before 86
    Element.prototype.replaceChildren = function () {
      while (this.lastChild) this.removeChild(this.lastChild);
      this.append.apply(this, arguments);
    };
  }
  if (!crypto.randomUUID) { // Chrome before 92
    crypto.randomUUID = function () {
      var b = crypto.getRandomValues(new Uint8Array(16)), s = '';
      b[6] = b[6] & 15 | 64;
      b[8] = b[8] & 63 | 128;
      for (var i = 0; i < 16; i++) s += (i === 4 || i === 6 || i === 8 || i === 10 ? '-' : '') + (b[i] + 256).toString(16).slice(1);
      return s;
    };
  }

  function explain(text) {
    var waiting = document.querySelector('.boot');
    if (!waiting || document.getElementById('retry')) return; // the app has started
    waiting.textContent = text;
    var again = document.createElement('button');
    again.id = 'retry';
    again.textContent = 'Try again';
    again.onclick = function () { location.reload(); };
    waiting.parentNode.appendChild(again);
  }
  var failed = function () {
    explain('PMS Tracker could not start. Check your internet. If it still does not open, update Google Chrome in the Play Store.');
  };
  addEventListener('error', failed, true);
  addEventListener('unhandledrejection', failed);
  setTimeout(function () { explain('This is taking long. Check your internet, then try again.'); }, 20000);
})();
