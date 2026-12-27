// Decides from a record's own words whether AI was used IN the attack. An AI company being attacked, or an AI
// product being the way in, doesn't count. When the words are unclear the answer is no.
const AI = String.raw`(?:AI|A\.I\.|[Aa]rtificial intelligence|LLMs?|[Ll]arge language models?)`;
const WHO = String.raw`(?:attackers?|intruders?|hackers?|criminals?|actors?|group|gang|culprits?|someone|third part(?:y|ies)|outsiders?|they|individual)`;
const BY = String.raw`(?:powered|driven|assisted|enabled|enhanced|augmented|orchestrated|generated|automated|led|run|supported|aided|based)`;
const DEED = String.raw`(?:attacks?|cyber-?attacks?|intrusions?|break-ins?|campaigns?|breach(?:es)?|hack(?:s|ing)?|malware|phishing|exploit(?:s|ation)?|operations?|methods?|(?:malicious|cyber|hacking) \w+|activity|techniques?|tool(?:s|ing)?)`;
const THING = String.raw`(?:tools?|tooling|techniques?|methods?|models?|agents?|assistants?|(?:\S+ )?frameworks?|systems?|automation|chatbots?)`;
const YES = [
  String.raw`(?<!(?:'s|’s|\bits|\btheir) )\bAI[- ]${BY}\b[^.;,]{0,30}\b${DEED}\b`,
  String.raw`\b(?:as|was|were|is|presumably|possibly|probably|likely|apparently|suspected) (?:\w+ )?AI[- ]${BY}\b`,
  String.raw`\b${WHO}\b[^.;]{0,80}\b(?:us(?:ed|es|ing)|with|via|relied on|relying on|leverag\w+|aided by|helped by|directed|ran|employ\w+) (?:\w+ ){0,3}${AI}[- ](?:\w+ ){0,2}${THING}\b`,
  String.raw`\b${WHO}\b[^.;]{0,60}\bus(?:ed|es|ing) ${AI}\b(?! (?:provider|vendor|company|firm|service|platform|product))`,
  String.raw`\b(?:attack|cyberattack|intrusion|breach|campaign|hack)s?\b[^.;]{0,60}\b(?:using|carried out (?:with|by)|conducted (?:with|by)|run by|driven by|enabled by|assisted by|powered by|with the help of|involving|helped by|linked to) (?:\w+ ){0,3}${AI}\b(?! (?:provider|vendor|company|firm))`,
  String.raw`\b${AI}(?: \w+){0,2} (?:was|were|had been|may have been) used\b`,
  String.raw`\b(?:consistent with|point(?:s|ed)? to|linked to) (?:\w+ ){0,3}${AI} ${THING}\b`,
  String.raw`\b(?:autonomous|rogue|malicious|near-autonomous) (?:AI|agentic)\b[^.;]{0,30}\b(?:agents?|attack|campaign|tool(?:s|ing)?)\b`,
  String.raw`\b[Aa]gentic['’"]? (?:techniques|attack|tooling|tools|intrusion|hacking|threat actor)`,
  String.raw`\bAI agent\b[^.;]{0,30}\b(?:bypass|breach|broke|attack|hack)\w*`,
].map((r) => new RegExp(r));
// "no evidence that AI was used", "unrelated to the AI-assisted attack on ..."
const NO = new RegExp(String.raw`\b(?:no (?:evidence|sign|indication)|not (?:clear|known|said)|unrelated to|not (?:linked|related) to|den(?:y|ied|ies))\b[^.;]{0,60}\b${AI}\b`);
export const usedAI = (...texts) => texts.some((t) => String(t || "").split(/(?<=[.;])\s+/).some((s) => YES.some((r) => r.test(s)) && !NO.test(s)));
