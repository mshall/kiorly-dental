// Branded public page (/p/:slug): the only script. It opens the print dialog for the QR section; the page itself works without it.
(function () {
  var b = document.getElementById("pp-print");
  if (b) b.addEventListener("click", function () { window.print(); });
})();
