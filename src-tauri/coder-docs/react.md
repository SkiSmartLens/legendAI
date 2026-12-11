# React

## Components and JSX
```jsx
function Greeting({ name, children }) {
  return <div className="card"><h2>Hello {name}</h2>{children}</div>;
}
<Greeting name="Ada"><p>Welcome</p></Greeting>
```
JSX rules: one parent element (or `<>...</>`), `className` not `class`, `htmlFor` not `for`, every tag closed (`<img />`), styles as objects `style={{ marginTop: 8 }}`, events in camelCase `onClick={handle}` (pass the function, don't call it). Component names start with a capital letter.

## useState
```jsx
const [count, setCount] = useState(0);
setCount(count + 1);
setCount((c) => c + 1);                       // when the new value depends on the old one
const [user, setUser] = useState({ name: "", age: 0 });
setUser({ ...user, name: "Ada" });            // make a new object; never change state in place
setItems([...items, newItem]); setItems(items.filter((i) => i.id !== id));
```
A state change re-renders the component; the new value shows on the next render, not right after `setX`.

## useEffect
```jsx
useEffect(() => {
  document.title = `${count} clicks`;
}, [count]);                     // runs after render when count changed
useEffect(() => {
  const id = setInterval(tick, 1000);
  return () => clearInterval(id); // clean up when the component goes away or before re-running
}, []);                          // [] = once after the first render
```
List every value from the component that the effect uses in the array. Don't set state that the effect depends on without a condition (endless loop).

## useRef
```jsx
const inputRef = useRef(null);
<input ref={inputRef} />;
inputRef.current.focus();
const timer = useRef(0);          // a value that survives renders without causing one
```

## useMemo, useCallback, useReducer, useContext
```jsx
const total = useMemo(() => items.reduce((s, i) => s + i.price, 0), [items]);
const onSave = useCallback(() => save(id), [id]);
function reducer(state, action) {
  switch (action.type) {
    case "add": return [...state, action.item];
    case "remove": return state.filter((i) => i.id !== action.id);
    default: return state;
  }
}
const [list, dispatch] = useReducer(reducer, []);
dispatch({ type: "add", item });
const Theme = createContext("light");
<Theme.Provider value="dark"><App /></Theme.Provider>;
const theme = useContext(Theme);
```

## Lists and keys
```jsx
<ul>{todos.map((t) => <li key={t.id}>{t.text}</li>)}</ul>
```
Each item needs a stable, unique `key` (an id, not the array index when items can move or be removed).

## Forms (controlled inputs)
```jsx
const [text, setText] = useState("");
<form onSubmit={(e) => { e.preventDefault(); add(text); setText(""); }}>
  <input value={text} onChange={(e) => setText(e.target.value)} />
  <input type="checkbox" checked={done} onChange={(e) => setDone(e.target.checked)} />
  <select value={size} onChange={(e) => setSize(e.target.value)}>...</select>
</form>
```

## Conditional rendering and lifting state
```jsx
{loading && <Spinner />}
{error ? <p className="error">{error}</p> : <List items={items} />}
```
When two components need the same data, keep the state in their closest common parent and pass it down as props, with functions to change it (`onChange={setValue}`).

## Fetching data
```jsx
const [data, setData] = useState(null);
const [error, setError] = useState("");
useEffect(() => {
  let alive = true;
  fetch("/api/items").then((r) => r.json()).then((d) => alive && setData(d)).catch((e) => setError(e.message));
  return () => { alive = false; };
}, []);
if (!data) return <p>Loading…</p>;
```

## Custom hooks
```jsx
function useLocalStorage(key, start) {
  const [v, setV] = useState(() => JSON.parse(localStorage.getItem(key) ?? "null") ?? start);
  useEffect(() => localStorage.setItem(key, JSON.stringify(v)), [key, v]);
  return [v, setV];
}
```
A hook is a function starting with `use` that calls other hooks.

## React without a build step
```html
<script src="vendor/react.production.min.js"></script>
<script src="vendor/react-dom.production.min.js"></script>
<script src="vendor/babel.min.js"></script>
<script type="text/babel">
  const { useState } = React;
  function App() { return <h1>Hi</h1>; }
  ReactDOM.createRoot(document.getElementById("root")).render(<App />);
</script>
```
Here `import` lines don't work: take hooks from the global `React` object. The react-page starter sets this up.

## Common React errors
- "Rules of Hooks": call hooks only at the top of a component or custom hook, never in loops, conditions or after an early return.
- "Each child in a list should have a unique key prop": add `key` to the outer element in `map`.
- "Too many re-renders": a setter is called during render, like `onClick={setOpen(true)}`; write `onClick={() => setOpen(true)}`.
- "Objects are not valid as a React child": render `obj.name`, not the object; use JSON.stringify to inspect.
- A value is stale in a timer or effect: use the function form `setX((x) => ...)` or add it to the effect's array.
- Nothing shows: check the browser console; the component must be returned and rendered into an element that exists.
