export const THEME_KEY = "hybrid_pm_theme";

/** Runs in <head> before the first paint, so a dark page never flashes white. */
export const THEME_SCRIPT = `(()=>{const q=matchMedia("(prefers-color-scheme: dark)");const f=()=>{let t=null;try{t=localStorage.getItem("${THEME_KEY}")}catch{}document.documentElement.dataset.theme=t==="dark"||(t!=="light"&&q.matches)?"dark":"light"};f();q.addEventListener("change",f);addEventListener("hybrid-pm:theme",f);addEventListener("storage",f)})()`;
