// Apply Z2 wording only to shared, static copy. Keep saved messages, user input
// and report/filter keys intact. Advertising metrics have a distinct meaning.
export function showWording(copy:string){
  return copy.replace(/advertising performance/g,'advertising effectiveness')
    .replace(/\bPerformance(s?)\b/g,'Show$1').replace(/\bperformance(s?)\b/g,'show$1');
}

// Convert only system venue labels in recorded correspondence. Keep the
// underlying record, addresses, quoted guest text and legal copy unchanged.
export function venueCopy(line:string){
  return line.replace(/^(New )Johannesburg(?= Corporate enquiry · )/,'$1Joburg')
    .replace(/^((?:Venue|Location|Location Acknowledgement): (?:The Spring Court · )?|Box Office · )Johannesburg(?=$| — The Spring Court)/,'$1Joburg')
    .replace(/^Johannesburg(?= · [0-9]{4}-[0-9]{2}-[0-9]{2})/,'Joburg');
}
