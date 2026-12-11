// Talks to the Python server's JSON API (server.py).
async function loadItems() {
  const res = await fetch("/api/items");
  showItems(await res.json());
}

function showItems(items) {
  const list = document.getElementById("items");
  list.innerHTML = "";
  for (const item of items) {
    const li = document.createElement("li");
    li.textContent = item.text;
    list.appendChild(li);
  }
}

async function addItem(e) {
  e.preventDefault();
  const input = document.getElementById("text");
  const text = input.value.trim();
  if (!text) return;
  await fetch("/api/items", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ text }) });
  input.value = "";
  loadItems();
}

document.getElementById("add").addEventListener("submit", addItem);
loadItems();
