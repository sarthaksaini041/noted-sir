export const LANGUAGES = [
  { code: "en-IN", name: "English", english: "English" },
  { code: "hi-IN", name: "हिन्दी", english: "Hindi" },
  { code: "bn-IN", name: "বাংলা", english: "Bengali" },
  { code: "gu-IN", name: "ગુજરાતી", english: "Gujarati" },
  { code: "kn-IN", name: "ಕನ್ನಡ", english: "Kannada" },
  { code: "ml-IN", name: "മലയാളം", english: "Malayalam" },
  { code: "mr-IN", name: "मराठी", english: "Marathi" },
  { code: "od-IN", name: "ଓଡ଼ିଆ", english: "Odia" },
  { code: "pa-IN", name: "ਪੰਜਾਬੀ", english: "Punjabi" },
  { code: "ta-IN", name: "தமிழ்", english: "Tamil" },
  { code: "te-IN", name: "తెలుగు", english: "Telugu" },
] as const;

export const isLanguage = (code: unknown): code is string => LANGUAGES.some((l) => l.code === code);
