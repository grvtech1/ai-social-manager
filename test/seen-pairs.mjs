// Made-up Hinglish pairs for the repeat rules (qc-seen-pairs.test.js). Each pair: [this video, an older one].
// HARMLESS pairs are two different videos and must stay silent; REPEATS are the same thing again and must be found.

export const LINES_HARMLESS = [
  ['ChatGPT ka naya feature', 'Gemini ka naya feature'],
  ['Kya ye sach hai', 'Kya ye kaam hai'],
  ['Day 12 of AI tools', 'Day 13 of AI tools'],
  ['Best free apps 2025', 'Best free apps 2026'],
  ['Phone ki battery bachao', 'Phone ki storage bachao'],
  ['WhatsApp ki ye setting abhi band karo', 'Instagram ki ye setting abhi band karo'],
  ['Free mein PPT kaise banaye', 'Free mein resume kaise banaye'],
  ['Google ka secret feature', 'YouTube ka secret feature'],
  ['Ye app aapka data padhta hai', 'Ye app aapka paisa bachata hai'],
  ['UPI fraud se kaise bache', 'OTP fraud se kaise bache'],
  ['5 AI tools for students', '7 AI tools for students'],
  ['Laptop slow hai to ye karo', 'Laptop garam hai to ye karo'],
  ['Instagram reels viral kaise karein', 'YouTube shorts viral kaise karein'],
  ['Bina editing video banao', 'Bina paise website banao'],
  ['Is button ka matlab jaante ho', 'Is symbol ka matlab jaante ho'],
  ['Claude se code likhwao', 'Gemini se email likhwao'],
  ['Yeh setting on rakhna zaroori hai', 'Yeh permission off rakhna zaroori hai'],
  ['AI se photo edit karo free', 'AI se video edit karo free'],
  ['Airtel ka naya plan', 'Jio ka naya plan'],
  ['Ye website band ho rahi hai', 'Ye website free ho rahi hai'],
];

export const LINES_REPEATS = [
  ['Phone slow kyun hota hai', 'Phone slow kyun hota hai'],
  ['Ye setting abhi band karo', 'Ye setting band karo abhi'],
  ['Stop paying for cloud storage', 'Stop paying for storage'],
  ['Free AI tool for notes', 'Ye free AI tool for notes'],
  ['Storage full? Ye karo', 'Storage full ye karo'],
  ['Band karo ye setting', 'Ye setting band karo'],
  ['WhatsApp ka hidden feature', 'WhatsApp ka ye hidden feature'],
  ['AI se PPT banao free mein', 'AI se free PPT banao'],
  ['Battery jaldi khatam hoti hai', 'Battery jaldi khatam ho rahi hai'],
  ['UPI fraud se kaise bache', 'UPI fraud se kaise bachein'],
  ['Ye app turant delete karo', 'Ye app abhi delete karo'],
  ['ChatGPT free mein use karo', 'ChatGPT ko free mein use karo'],
  ['Internet fast kaise karein', 'Internet fast kaise kare'],
  ['Phone hack hua hai kya', 'Kya phone hack hua hai'],
  ['Gemini ka naya feature', 'Gemini ka naya feature aa gaya'],
  ['Resume AI se banao', 'AI se resume banao'],
  ['Yeh galti mat karna', 'Ye galti mat karna'],
  ['Free WiFi ka khatra', 'Free WiFi ka bada khatra'],
  ['Storage', 'Storage'],
  ['नया फीचर आ गया', 'ये नया फीचर आ गया'],
];

export const OPENINGS_HARMLESS = [
  ['Aaj main aapko ek free tool dikhata hoon', 'Aaj main aapko ek khatarnaak setting dikhata hoon'],
  ['Kya aapko pata hai ki phone sab sunta hai', 'Kya aapko pata hai UPI ki ek limit hoti hai'],
  ['Agar aapka phone slow hai', 'Agar aapka laptop garam hai'],
  ['Ye app aapka data chura raha hai', 'Ye app aapka paisa bacha sakta hai'],
  ['Doston aaj ki video mein free apps dekhenge', 'Doston aaj ki video mein AI tools dekhenge'],
  ['Ek minute mein PPT banao', 'Ek minute mein resume banao'],
  ['Google ne abhi ek naya tool nikala', 'OpenAI ne abhi ek naya model nikala'],
  ['Phone ki battery jaldi khatam hoti hai', 'Phone ki storage jaldi bhar jaati hai'],
  ['Is setting ko on karte hi phone fast', 'Is setting ko off karte hi data bachega'],
  ['5 free AI tools jo students ke liye', '5 free AI apps jo creators ke liye'],
];

export const OPENINGS_REPEATS = [
  ['Ye setting abhi band karo warna phone slow hoga', 'Ye setting abhi band karo warna phone slow hoga'],
  ['Toh ye setting abhi band karo', 'Ye setting abhi band karo'],
  ['So phone slow kyun hota hai', 'Phone slow kyun hota hai'],
  ['Arre ruko! Ye mat karna', 'Ruko! Ye mat karna'],
  ['Ye wali setting abhi band karo', 'Ye setting abhi band karo'],
  ['Ruko zara! Aapka phone hack ho sakta hai', 'Ruko zara! Ye link mat kholna'],
  ['Hello doston, ye phone garam kyun hota hai', 'Ye phone garam kyun hota hai'],
  ['Kya aapka WhatsApp hack hua hai', 'Aapka WhatsApp hack hua hai kya'],
  ['Storage full ho gayi? Delete mat karo', 'Storage full ho gayi? Ye karo'],
  ['Agar aap UPI use karte ho toh ye suno', 'Agar aap UPI use karte ho to dhyan do'],
];

// The second batch: written after the rules were set, and the rules were not changed for it. It shows what they do with pairs
// they were not shaped on.
export const LATER_LINES_HARMLESS = [
  ['Instagram ka naya update', 'WhatsApp ka naya update'],
  ['Phone chori ho jaye to kya karein', 'Phone kho jaye to kya karein'],
  ['Free mein English kaise seekhein', 'Free mein coding kaise seekhein'],
  ['Ye AI aapki awaz copy karta hai', 'Ye AI aapki photo copy karta hai'],
  ['Aadhaar ka galat use roko', 'PAN card ka galat use roko'],
  ['ChatGPT se paise kaise kamayein', 'ChatGPT se notes kaise banayein'],
  ['Top 3 Chrome extensions', 'Top 3 Android apps'],
  ['Gmail storage khali karo', 'Google Photos storage khali karo'],
  ['Ye number kabhi mat uthana', 'Ye link kabhi mat kholna'],
  ['AI tool of the day: Gamma', 'AI tool of the day: Napkin'],
];

export const LATER_LINES_REPEATS = [
  ['Phone chori ho jaye to kya karein', 'Phone chori ho jaye to ye karein'],
  ['Gmail storage khali karo', 'Gmail ka storage khali karo'],
  ['ChatGPT se paise kaise kamayein', 'ChatGPT se paise kamane ka tarika'],
  ['Ye number kabhi mat uthana', 'Ye number kabhi bhi mat uthana'],
  ['Aadhaar ka galat use roko', 'Apne Aadhaar ka galat use roko'],
  ['Free mein English kaise seekhein', 'English free mein kaise seekhein'],
  ['Instagram ka naya update', 'Instagram ka naya update aa gaya'],
  ['WhatsApp chat chhupao', 'WhatsApp chat kaise chhupayein'],
  ['Slow phone fast karo', 'Slow phone ko fast kare'],
  ['Ye AI aapki awaz copy kar sakta hai', 'Ye AI aapki awaz copy karta hai'],
];

export const LATER_OPENINGS_HARMLESS = [
  ['Aaj main aapko ek aisi website bataunga', 'Aaj main aapko ek aisa app bataunga'],
  ['Agar aap student ho toh ye video aapke liye hai', 'Agar aap creator ho toh ye video aapke liye hai'],
  ['Kya aap bhi raat ko phone chalate ho', 'Kya aap bhi din bhar reels dekhte ho'],
  ['Ye dekho, maine AI se ek gaana banaya', 'Ye dekho, maine AI se ek logo banaya'],
  ['Sabse pehle apne phone ki settings kholo', 'Sabse pehle Chrome ko update karo'],
];

export const LATER_OPENINGS_REPEATS = [
  ['Agar aapka phone chori ho gaya to ye karo', 'Aapka phone chori ho gaya to sabse pehle ye karo'],
  ['Ye wala scam abhi bahut chal raha hai', 'Ye scam abhi bahut chal raha hai'],
  ['Ek minute ruko, ye app delete karo', 'Ek minute ruko, pehle ye sun lo'],
  ['Kya aapko bhi aise message aate hain', 'Aapko bhi aise message aate hain kya'],
  ['Free mein PPT banana hai to suno', 'PPT free mein banana hai to dekho'],
];
