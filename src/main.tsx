import { render } from "@solidjs/web";
import App from "./App";
import "./styles.css";

render(() => <App />, document.getElementById("root")!);

if ("serviceWorker" in navigator && import.meta.env.PROD) {
  addEventListener("load", () => navigator.serviceWorker.register("/sw.js"));
}
