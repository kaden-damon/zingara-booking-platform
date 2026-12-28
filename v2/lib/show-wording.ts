// Apply Z2 wording only to shared, static copy. Keep saved messages, user input
// and report/filter keys intact. Advertising metrics have a distinct meaning.
export function showWording(copy:string){
  return copy.replace(/advertising performance/g,'advertising effectiveness')
    .replace(/\bPerformance(s?)\b/g,'Show$1').replace(/\bperformance(s?)\b/g,'show$1');
}
