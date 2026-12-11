// Runs after the page has loaded (the script tag is at the end of <body>).
let clicks = 0;

function onAction() {
  clicks += 1;
  setMessage(`You clicked ${clicks} time${clicks === 1 ? "" : "s"}.`);
}

function setMessage(text) {
  document.getElementById("message").textContent = text;
}

function init() {
  document.getElementById("action").addEventListener("click", onAction);
}

init();
