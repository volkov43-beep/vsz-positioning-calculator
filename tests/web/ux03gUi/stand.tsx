import { createRoot } from "react-dom/client";
import { Harness } from "./Harness";
import { sample } from "./fixture";

const options = new URLSearchParams(location.search);
createRoot(document.getElementById("root")!).render(
  <Harness initial={sample(options.has("example"), options.has("long"))} />
);
