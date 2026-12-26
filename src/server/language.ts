export type GenieLang = "en" | "hi" | "hinglish";

const DEVANAGARI = /[\u0900-\u097F]/;

const HINGLISH_MARKERS =
  /\b(mujhe|mujhko|chahiye|chahie|dikhao|dikhaao|batao|bataao|kya|hai|hain|karo|kar do|nahi|nahin|haan|haanji|theek|bilkul|mera|meri|mere|khana|khao|teekha|tikha|masaledar|chawal|kitna|kitne|kahan|kab|saaf|khali|daal|dal do|hata|hatao|pichle|pichhle|sasta|mehenga|bhook|accha|acha|kripya|please dikhao|order karo|add karo|hata do)\b/i;

const DEVANAGARI_PHRASES: Array<[RegExp, string]> = [
  [/हाँ जी|हां जी|हाँजी|हांजी/g, "haanji"],
  [/कहाँ है|कहां है|किधर है|कहाँ|कहां/g, "where is"],
  [/ठीक है/g, "theek hai"],
  [/कर दो/g, "kar do"],
  [/मत करो/g, "mat karo"],
  [/रहने दो/g, "rehne do"],
  [/हाँ|हां/g, "haan"],
  [/नहीं|नही/g, "nahi"],
  [/बिल्कुल|बिलकुल/g, "bilkul"],
  [/मुझे|मुझको/g, "i want"],
  [/चाहिए/g, "want"],
  [/दिखाओ|दिखाइए|दिखा दो/g, "show"],
  [/बताओ|बताइए/g, "tell"],
  [/लिस्ट करो|सूची/g, "list"],
  [/क्या|कौन सा|कौनसी|कौन सी|कौन से/g, "what"],
  [/मेनू/g, "menu"],
  [/रेस्टोरेंट|रेस्टोरेंट्स|होटल/g, "restaurant"],
  [/खुले|खुला/g, "open"],
  [/बंद/g, "closed"],
  [/कार्ट में क्या है|कार्ट में क्या|टोकरी में क्या है/g, "show cart"],
  [/कार्ट|टोकरी|थैला/g, "cart"],
  [/ऑर्डर लिस्ट|आर्डर लिस्ट/g, "order list"],
  [/पिछले ऑर्डर|पिछला ऑर्डर|पुराने ऑर्डर|ऑर्डर हिस्ट्री/g, "order history"],
  [/ऑर्डर|आर्डर/g, "order"],
  [/साफ करो|खाली करो|साफ़ करो/g, "clear"],
  [/डाल दो|जोड़ दो|ऐड करो/g, "add"],
  [/हटा दो|निकाल दो/g, "remove"],
  [/चाइनीज|चायनीज|चीनी खाना/g, "chinese"],
  [/साउथ इंडियन|दक्षिण भारतीय/g, "south indian"],
  [/नॉर्थ इंडियन|उत्तर भारतीय/g, "north indian"],
  [/स्ट्रीट फूड|चाट/g, "street food"],
  [/मिठाई|डेजर्ट|डेज़र्ट/g, "dessert"],
  [/सीफूड|समुद्री/g, "seafood"],
  [/हेल्दी|स्वस्थ/g, "healthy"],
  [/बिरयानी|बिरियानी/g, "biryani"],
  [/मसाला डोसा|मशाला डोसा/g, "masala dosa"],
  [/मैसूर मसाला डोसा|मैसूर डोसा/g, "mysore masala dosa"],
  [/चिकन बिरयानी|चिकन बिरियानी/g, "chicken biryani"],
  [/पनीर बिरयानी/g, "paneer biryani"],
  [/फ्राइड राइस/g, "fried rice"],
  [/डोसा|डोसे/g, "dosa"],
  [/इडली/g, "idli"],
  [/पनीर/g, "paneer"],
  [/पराठा|परांठा/g, "paratha"],
  [/खिचड़ी|खिचडी/g, "khichdi"],
  [/पोहा/g, "poha"],
  [/थाली/g, "thali"],
  [/नूडल्स|नूडल/g, "noodles"],
  [/चावल/g, "rice"],
  [/मसालेदार|तीखा|स्पाइसी/g, "spicy"],
  [/शाकाहारी|वेज/g, "vegetarian"],
  [/जैन/g, "jain"],
  [/कीमत|दाम|कितने का|कितना|कितनी|कितने/g, "price"],
  [/एलर्जी|एलर्जेन/g, "allergen"],
  [/डिलीवरी फीस|डिलीवरी शुल्क/g, "delivery fee"],
  [/डिलीवरी/g, "delivery"],
  [/मेरा|मेरी|मेरे/g, "my"],
  [/ट्रैक/g, "track"],
  [/रद्द करो|कैंसल करो|कैंसल/g, "cancel order"],
  [/मदद|हेल्प/g, "help"],
  [/सुझाव|क्या खाऊँ|क्या खाऊं|क्या खाएं|क्या सुझाव/g, "suggest"],
  [/मुझे भूख लगी है|भूख लगी है|भूख लगी|भूखा हूँ|भूखी हूँ/g, "i am hungry"],
  [/नाश्ता|नाश्ते/g, "breakfast"],
  [/सस्ता|सस्ती/g, "cheap"],
  [/जल्दी डिलीवरी|सबसे जल्दी|जल्दी/g, "fast"],
  [/मीठा|मीठी/g, "sweet"],
  [/ग्लूटेन फ्री|ग्लूटेन-फ्री|ग्लूटेन मुक्त/g, "gluten free"],
  [/चेकआउट/g, "checkout"],
  [/दो के लिए/g, "for two"],
  [/से कम|के अंदर|के अन्दर|तक/g, "under"],
  [/मिनट/g, "minutes"],
  [/प्रोफाइल|प्रोफ़ाइल/g, "my profile"],
  [/हाँ बोलो|यस/g, "yes"],
];

const HINGLISH_PHRASES: Array<[RegExp, string]> = [
  [/\b(mujhe|mujhko)\b/gi, "i want"],
  [/\b(chahiye|chahie)\b/gi, "want"],
  [/\b(dikhao|dikhaao|dikha do)\b/gi, "show"],
  [/\b(batao|bataao)\b/gi, "tell"],
  [/\bcart mein kya hai\b/gi, "show cart"],
  [/\b(kya|kaunsa|kaun si)\b/gi, "what"],
  [/\b(khana|khao|khaana)\b/gi, "eat"],
  [/\b(teekha|tikha|masaledar)\b/gi, "spicy"],
  [/\b(chawal)\b/gi, "rice"],
  [/\b(chainese|chainij|chini)\b/gi, "chinese"],
  [/\b(dakshin bharatiya|southindian)\b/gi, "south indian"],
  [/\b(uttar bharatiya|northindian)\b/gi, "north indian"],
  [/\b(mithai|meetha)\b/gi, "dessert"],
  [/\b(kitna|kitne ka|daam|keemat)\b/gi, "price"],
  [/\b(kahan hai|kidhar hai|khan hai|khaan hai)\b/gi, "where is"],
  [/\b(pichle order|pichhle order|pichhale order|purane order|order history dikhao)\b/gi, "order history"],
  [/\bcart mein kya hai\b/gi, "show cart"],
  [/\bcart men what hai\b/gi, "show cart"],
  [/\bcart mein what hai\b/gi, "show cart"],
  [/\b(cart saaf|cart khali|thaila saaf)\b/gi, "clear cart"],
  [/\b(daal do|dal do|add karo|jodo)\b/gi, "add"],
  [/\b(hata do|hatao|nikal do)\b/gi, "remove"],
  [/\b(saaf karo|khali karo)\b/gi, "clear"],
  [/\b(ke andar|se kam|tak)\b/gi, "under"],
  [/\b(do ke liye)\b/gi, "for two"],
  [/\b(kya khau|kya khaun|kya khaye)\b/gi, "suggest"],
  [/\b(bhookh lagi|bhukh lagi|bhook lagi|bhookh|bhukh)\b/gi, "hungry"],
  [/\b(nashta|nasta)\b/gi, "breakfast"],
  [/\b(sasta|sasti)\b/gi, "cheap"],
  [/\b(jaldi delivery|sabse jaldi|jaldi)\b/gi, "fast"],
  [/\b(meetha|meethi)\b/gi, "sweet"],
  [/\b(kripya)\b/gi, "please"],
  [/\b(mera cart|meri cart|mera bag)\b/gi, "my cart"],
  [/\bcart (show|dikhao|batao)\b/gi, "show cart"],
  [/\b(show|tell) cart\b/gi, "show cart"],
  [/\b(order karo)\b/gi, "order"],
  [/\b(biriyani)\b/gi, "biryani"],
];

const CONS: Record<string, string> = {
  क: "k",
  ख: "kh",
  ग: "g",
  घ: "gh",
  च: "ch",
  छ: "chh",
  ज: "j",
  झ: "jh",
  ट: "t",
  ठ: "th",
  ड: "d",
  ढ: "dh",
  ण: "n",
  त: "t",
  थ: "th",
  द: "d",
  ध: "dh",
  न: "n",
  प: "p",
  फ: "ph",
  ब: "b",
  भ: "bh",
  म: "m",
  य: "y",
  र: "r",
  ल: "l",
  व: "v",
  श: "sh",
  ष: "sh",
  स: "s",
  ह: "h",
  क्ष: "ksh",
  त्र: "tr",
  ज्ञ: "gy",
  ड़: "d",
  ढ़: "dh",
  फ़: "f",
  ज़: "z",
};

const MATRA: Record<string, string> = {
  "ा": "aa",
  "ि": "i",
  "ी": "ee",
  "ु": "u",
  "ू": "oo",
  "े": "e",
  "ै": "ai",
  "ो": "o",
  "ौ": "au",
  "्": "",
  "ं": "n",
  "ँ": "n",
  "ः": "h",
};

const VOWEL: Record<string, string> = {
  अ: "a",
  आ: "aa",
  इ: "i",
  ई: "ee",
  उ: "u",
  ऊ: "oo",
  ए: "e",
  ऐ: "ai",
  ओ: "o",
  औ: "au",
};

function normalizeTransliteration(text: string): string {
  return text
    .replace(/aa/g, "a")
    .replace(/ee/g, "i")
    .replace(/oo/g, "u")
    .replace(/masaala/g, "masala")
    .replace(/dosaa/g, "dosa")
    .replace(/birayaani|biriyaani|biryani/g, "biryani");
}

function transliterateDevanagari(text: string): string {
  let out = "";
  let converted = "";
  const flushConverted = () => {
    if (!converted) return;
    out += normalizeTransliteration(converted);
    converted = "";
  };
  for (let i = 0; i < text.length; i++) {
    const pair = text.slice(i, i + 2);
    if (CONS[pair]) {
      converted += CONS[pair];
      i += 1;
      const next = text[i + 1];
      if (next && MATRA[next] !== undefined) {
        converted += MATRA[next];
        i += 1;
      } else if (!next || /\s|[A-Za-z0-9]/.test(next) || VOWEL[next] || !CONS[next]) {
        if (next && CONS[next]) converted += "a";
      }
      continue;
    }
    const ch = text[i];
    if (VOWEL[ch]) converted += VOWEL[ch];
    else if (MATRA[ch] !== undefined) converted += MATRA[ch];
    else if (CONS[ch]) {
      converted += CONS[ch];
      const next = text[i + 1];
      if (next && MATRA[next] !== undefined) {
        converted += MATRA[next];
        i += 1;
      } else if (next && CONS[next]) {
        converted += "a";
      }
    } else {
      flushConverted();
      out += ch;
    }
  }
  flushConverted();
  return out;
}

function applyPairs(text: string, pairs: Array<[RegExp, string]>): string {
  return pairs.reduce((current, [pattern, replacement]) => current.replace(pattern, replacement), text);
}

export function detectLanguage(text: string): GenieLang {
  const value = text.trim();
  if (!value) return "en";
  if (DEVANAGARI.test(value)) return "hi";
  if (HINGLISH_MARKERS.test(value)) return "hinglish";
  return "en";
}

export function toPlannerText(text: string): string {
  let next = text.trim();
  next = applyPairs(next, DEVANAGARI_PHRASES);
  if (DEVANAGARI.test(next)) next = transliterateDevanagari(next);
  next = applyPairs(next, HINGLISH_PHRASES);
  next = next.replace(/\b(\d{2,5})\s+under\b/gi, "under $1");
  next = next.replace(/\bcart show\b/gi, "show cart");
  return next.replace(/\s+/g, " ").trim();
}

export function isYes(text: string): boolean {
  const normalized = toPlannerText(text).trim();
  return /^(yes|y|yeah|yep|confirm|place( it| the order)?|go ahead|ok(ay)?|sure|haan|ha|haanji|theek hai|kar do|bilkul)$/i.test(
    normalized,
  );
}

export function isNo(text: string): boolean {
  const normalized = toPlannerText(text).trim();
  return /^(no|n|nope|cancel|stop|don't|do not|nahi|nahin|mat karo|rehne do)$/i.test(normalized);
}

const HI_REPLACEMENTS: Array<[RegExp, string]> = [
  [/Let's start fresh\. Tell me the dish or cuisine you want, plus any budget or time limit, and I will look again\./gi, "नए सिरे से शुरू करते हैं। डिश या क्यूज़ीन बताइए, और बजट या समय सीमा हो तो वह भी लिखिए।"],
  [/I could not complete that just now\. Please try again\./gi, "अभी यह पूरा नहीं हो सका। कृपया फिर कोशिश करें।"],
  [/Reply yes to place this order, or no to cancel\./gi, "यह ऑर्डर करने के लिए हाँ लिखें, रद्द करने के लिए नहीं।"],
  [/Please confirm once more: reply yes to place it, or no to cancel\./gi, "एक बार और पुष्टि करें: ऑर्डर के लिए हाँ लिखें, रद्द करने के लिए नहीं।"],
  [/This total is above ₹2,000, so I will ask you to confirm twice\./gi, "यह कुल ₹2,000 से अधिक है, इसलिए मैं दो बार पुष्टि माँगूँगा।"],
  [/Okay, I did not place the order\. Your cart is still saved if you want to change it\./gi, "ठीक है, ऑर्डर नहीं किया। कार्ट सेव है, बदलना हो तो बताइए।"],
  [/Okay, I did not add the alternative\. Nothing was ordered\./gi, "ठीक है, विकल्प नहीं जोड़ा। कुछ ऑर्डर नहीं हुआ।"],
  [/You have no past orders on this account yet\./gi, "इस अकाउंट पर अभी कोई पिछला ऑर्डर नहीं है।"],
  [/Here is the order history for this account:/gi, "इस अकाउंट की ऑर्डर हिस्ट्री:"],
  [/You have no orders to track yet\./gi, "ट्रैक करने के लिए अभी कोई ऑर्डर नहीं है।"],
  [/There is no cancellable order right now\./gi, "अभी रद्द करने लायक कोई ऑर्डर नहीं है।"],
  [/Your cart is already empty\. The order list has nothing in it\./gi, "कार्ट पहले से खाली है। ऑर्डर लिस्ट में कुछ नहीं है।"],
  [/Cleared the cart\. The order list is empty now\./gi, "कार्ट साफ कर दिया। ऑर्डर लिस्ट अब खाली है।"],
  [/Your cart is already empty, so there is nothing to remove\./gi, "कार्ट पहले से खाली है, हटाने के लिए कुछ नहीं है।"],
  [/Tell me which dish to remove from the cart\./gi, "कार्ट से कौन सी डिश हटानी है, बताइए।"],
  [/Tell me which dish to add to the cart\./gi, "कार्ट में कौन सी डिश जोड़नी है, बताइए।"],
  [/Here is the current cart, your order list\./gi, "यह आपका मौजूदा कार्ट, यानी ऑर्डर लिस्ट है।"],
  [/Your cart is empty\. The order list has nothing in it\./gi, "कार्ट खाली है। ऑर्डर लिस्ट में कुछ नहीं है।"],
  [/Your cart, the current order list, from/gi, "आपका कार्ट, मौजूदा ऑर्डर लिस्ट,"],
  [/Tell me the dish name if you want me to add one\./gi, "जोड़ने के लिए डिश का नाम बताइए।"],
  [/Tell me if you want me to add one\./gi, "जोड़ना हो तो बताइए।"],
  [/I will only look for that dish\./gi, "मैं केवल वही डिश देखूँगा।"],
  [/Nothing was added to the cart\./gi, "कार्ट में कुछ नहीं जोड़ा गया।"],
  [/Nothing was added\./gi, "कुछ नहीं जोड़ा गया।"],
  [/I could not find/gi, "मुझे नहीं मिला"],
  [/I could not/gi, "मैं नहीं कर सका"],
  [/Please try again\./gi, "कृपया फिर कोशिश करें।"],
  [/Cart preview from/gi, "कार्ट प्रीव्यू"],
  [/Only (.+) dishes:/gi, "केवल $1 डिश:"],
  [/Only (.+) matches:/gi, "केवल $1 मैच:"],
  [/open (.+) restaurants in/gi, "खुले $1 रेस्टोरेंट"],
  [/restaurants are open in/gi, "रेस्टोरेंट खुले हैं"],
  [/Ask for one cuisine or dish and I will list only those\./gi, "एक क्यूज़ीन या डिश पूछिए, मैं केवल वही दिखाऊँगा।"],
  [/Cuisines in/gi, "क्यूज़ीन"],
  [/What kind of food should I look for, and do you have a budget or time limit\?/gi, "किस तरह का खाना देखूँ, और बजट या समय सीमा है?"],
  [/I can help, but I need one detail first:/gi, "मैं मदद कर सकता हूँ, पहले एक बात बताइए:"],
  [/I can list a cuisine or dish, add a named item, check the cart, or track an order\. What cuisine or dish should I look for, and do you have a budget\?/gi, "मैं क्यूज़ीन या डिश दिखा सकता हूँ, कार्ट देख सकता हूँ, या ऑर्डर ट्रैक कर सकता हूँ। कौन सी क्यूज़ीन या डिश देखूँ, और बजट है?"],
  [/I can list open restaurants, show only one cuisine or dish, answer menu, price, allergen, hours, cart, delivery, and order history questions, add a named dish, preview the cart, place an order after you say yes, track delivery, or cancel before it goes out\./gi, "मैं खुले रेस्टोरेंट, एक क्यूज़ीन या डिश, मेनू, कीमत, एलर्जी, समय, कार्ट, डिलीवरी और ऑर्डर हिस्ट्री बता सकता हूँ। नाम वाली डिश जोड़ सकता हूँ, कार्ट दिखा सकता हूँ, आपके हाँ के बाद ऑर्डर कर सकता हूँ, डिलीवरी ट्रैक कर सकता हूँ, या निकलने से पहले रद्द कर सकता हूँ।"],
  [/Delivery is ₹29\. ETA is the dish prep time plus travel from the restaurant to (.+), with at least 8 minutes of travel\./gi, "डिलीवरी ₹29 है। समय डिश के पकने और रेस्टोरेंट से $1 तक के सफर का है, कम से कम 8 मिनट।"],
  [/You are ordering in/gi, "आप ऑर्डर कर रहे हैं"],
  [/Diet:/gi, "डाइट:"],
  [/Allergens:/gi, "एलर्जी:"],
  [/Budget:/gi, "बजट:"],
  [/Added /gi, "जोड़ा "],
  [/Removed /gi, "हटाया "],
  [/from the cart/gi, "कार्ट से"],
  [/to the cart/gi, "कार्ट में"],
  [/The order list is empty now\./gi, "ऑर्डर लिस्ट अब खाली है।"],
  [/I will keep tracking it here\./gi, "मैं यहीं ट्रैक करता रहूँगा।"],
  [/is closed and cannot take orders\. Nothing was added\./gi, "बंद है और ऑर्डर नहीं ले सकता। कुछ नहीं जोड़ा गया।"],
  [/I suggest /gi, "मैं सुझाव देता हूँ: "],
  [/Subtotal /gi, "सबटोटल "],
  [/Total /gi, "कुल "],
  [/delivery /gi, "डिलीवरी "],
  [/ETA about /gi, "समय लगभग "],
  [/ min to /gi, " मिनट, पता "],
  [/Reply yes if you want me to add that instead\./gi, "वह जोड़ना हो तो हाँ लिखें।"],
  [/A real alternative is/gi, "एक सही विकल्प है"],
  [/Every vegetarian Chinese dish in this catalogue lists soy, so I will not add Chinese food\. What else should I look for, and do you have a budget\?/gi, "इस कैटलॉग की हर वेज चाइनीज डिश में सोया है, इसलिए मैं चाइनीज नहीं जोड़ूँगा। और क्या देखूँ, और बजट है?"],
];

const HINGLISH_REPLACEMENTS: Array<[RegExp, string]> = [
  [/Let's start fresh\. Tell me the dish or cuisine you want, plus any budget or time limit, and I will look again\./gi, "Naye sire se start karte hain. Dish ya cuisine batao, aur budget ya time limit ho to woh bhi likho."],
  [/I could not complete that just now\. Please try again\./gi, "Abhi yeh complete nahi ho saka. Please phir try karo."],
  [/Reply yes to place this order, or no to cancel\./gi, "Order place karne ke liye haan likho, cancel ke liye nahi."],
  [/Please confirm once more: reply yes to place it, or no to cancel\./gi, "Ek baar aur confirm karo: order ke liye haan likho, cancel ke liye nahi."],
  [/This total is above ₹2,000, so I will ask you to confirm twice\./gi, "Yeh total ₹2,000 se zyada hai, isliye main do baar confirm maangunga."],
  [/Okay, I did not place the order\. Your cart is still saved if you want to change it\./gi, "Theek hai, order place nahi kiya. Cart save hai, change karna ho to batao."],
  [/Okay, I did not add the alternative\. Nothing was ordered\./gi, "Theek hai, alternative add nahi kiya. Kuch order nahi hua."],
  [/You have no past orders on this account yet\./gi, "Is account par abhi koi pichla order nahi hai."],
  [/Here is the order history for this account:/gi, "Is account ki order history:"],
  [/You have no orders to track yet\./gi, "Track karne ke liye abhi koi order nahi hai."],
  [/There is no cancellable order right now\./gi, "Abhi cancel karne layak koi order nahi hai."],
  [/Your cart is already empty\. The order list has nothing in it\./gi, "Cart pehle se khaali hai. Order list mein kuch nahi hai."],
  [/Cleared the cart\. The order list is empty now\./gi, "Cart saaf kar diya. Order list ab khaali hai."],
  [/Your cart is already empty, so there is nothing to remove\./gi, "Cart pehle se khaali hai, hatane ke liye kuch nahi hai."],
  [/Tell me which dish to remove from the cart\./gi, "Cart se kaunsi dish hatani hai, batao."],
  [/Tell me which dish to add to the cart\./gi, "Cart mein kaunsi dish add karni hai, batao."],
  [/Here is the current cart, your order list\./gi, "Yeh aapka current cart, yaani order list hai."],
  [/Your cart is empty\. The order list has nothing in it\./gi, "Cart khaali hai. Order list mein kuch nahi hai."],
  [/Your cart, the current order list, from/gi, "Aapka cart, current order list,"],
  [/Tell me the dish name if you want me to add one\./gi, "Add karne ke liye dish ka naam batao."],
  [/Tell me if you want me to add one\./gi, "Add karna ho to batao."],
  [/I will only look for that dish\./gi, "Main sirf wahi dish dekhunga."],
  [/Nothing was added to the cart\./gi, "Cart mein kuch add nahi hua."],
  [/Nothing was added\./gi, "Kuch add nahi hua."],
  [/I could not find/gi, "Mujhe nahi mila"],
  [/I could not/gi, "Main nahi kar saka"],
  [/Please try again\./gi, "Please phir try karo."],
  [/Cart preview from/gi, "Cart preview"],
  [/Only (.+) dishes:/gi, "Sirf $1 dishes:"],
  [/Only (.+) matches:/gi, "Sirf $1 matches:"],
  [/open (.+) restaurants in/gi, "khule $1 restaurants"],
  [/restaurants are open in/gi, "restaurants khule hain"],
  [/Ask for one cuisine or dish and I will list only those\./gi, "Ek cuisine ya dish poocho, main sirf wahi dikhaunga."],
  [/Cuisines in/gi, "Cuisines"],
  [/What kind of food should I look for, and do you have a budget or time limit\?/gi, "Kis tarah ka khana dekhun, aur budget ya time limit hai?"],
  [/I can help, but I need one detail first:/gi, "Main help kar sakta hoon, pehle ek baat batao:"],
  [/I can list a cuisine or dish, add a named item, check the cart, or track an order\. What cuisine or dish should I look for, and do you have a budget\?/gi, "Main cuisine ya dish dikha sakta hoon, cart dekh sakta hoon, ya order track kar sakta hoon. Kaunsi cuisine ya dish dekhun, aur budget hai?"],
  [/I can list open restaurants, show only one cuisine or dish, answer menu, price, allergen, hours, cart, delivery, and order history questions, add a named dish, preview the cart, place an order after you say yes, track delivery, or cancel before it goes out\./gi, "Main khule restaurants, ek cuisine ya dish, menu, price, allergy, hours, cart, delivery aur order history bata sakta hoon. Named dish add kar sakta hoon, cart dikha sakta hoon, aapke haan ke baad order kar sakta hoon, delivery track kar sakta hoon, ya nikalne se pehle cancel kar sakta hoon."],
  [/Delivery is ₹29\. ETA is the dish prep time plus travel from the restaurant to (.+), with at least 8 minutes of travel\./gi, "Delivery ₹29 hai. ETA dish prep time plus restaurant se $1 tak travel hai, kam se kam 8 minutes."],
  [/You are ordering in/gi, "Aap order kar rahe ho"],
  [/Added /gi, "Add kiya "],
  [/Removed /gi, "Hata diya "],
  [/from the cart/gi, "cart se"],
  [/to the cart/gi, "cart mein"],
  [/The order list is empty now\./gi, "Order list ab khaali hai."],
  [/I will keep tracking it here\./gi, "Main yahin track karta rahunga."],
  [/is closed and cannot take orders\. Nothing was added\./gi, "band hai aur order nahi le sakta. Kuch add nahi hua."],
  [/I suggest /gi, "Main suggest karta hoon: "],
  [/Reply yes if you want me to add that instead\./gi, "Woh add karna ho to haan likho."],
  [/A real alternative is/gi, "Ek sahi alternative hai"],
  [/Every vegetarian Chinese dish in this catalogue lists soy, so I will not add Chinese food\. What else should I look for, and do you have a budget\?/gi, "Is catalogue ki har veg Chinese dish mein soy hai, isliye main Chinese add nahi karunga. Aur kya dekhun, aur budget hai?"],
];

function alreadyLocalized(reply: string, lang: GenieLang): boolean {
  if (lang === "hi") return DEVANAGARI.test(reply);
  if (lang === "hinglish") return HINGLISH_MARKERS.test(reply) && !/^Only |^Cart preview|^Added |^I could/i.test(reply);
  return true;
}

export function localizeReply(reply: string, lang: GenieLang): string {
  if (!reply || lang === "en" || alreadyLocalized(reply, lang)) return reply;
  const pairs = lang === "hi" ? HI_REPLACEMENTS : HINGLISH_REPLACEMENTS;
  return pairs.reduce((current, [pattern, replacement]) => current.replace(pattern, replacement), reply);
}

export function speechLang(text: string): string {
  return detectLanguage(text) === "hi" ? "hi-IN" : "en-IN";
}
