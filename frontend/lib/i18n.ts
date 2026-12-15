import type { EyeState, Language } from "@/types/assistant";
import { clientConfig } from "./config";

/**
 * Interface text. The Tamil and Sinhala strings are first drafts:
 * have a native speaker review them before deployment.
 */
type Dict = {
  states: Record<EyeState, string>;
  queued: (n: number) => string;
  hints: {
    tapToSpeak: string;
    tapToStop: string;
    micOn: string;
    /** Wake-word mode. `{wake}` is replaced by the wake phrase (kept in English: it is what the detector hears). */
    sayWake: string;
    tapToAsk: string;
    enable: string;
    enableNote: string;
    resume: string;
    micWake: string;
    micRecording: string;
  };
  actions: { speak: string; stop: string; replay: string; interrupt: string; retry: string; dismiss: string };
  status: { online: string; offline: string; connecting: string; unpaired: string; simulation: string };
  pairing: { title: string; help: string; tabletId: string; code: string; submit: string; failed: string };
  you: string;
  assistant: string;
  autoLanguage: string;
  detected: string;
  errors: Record<string, string>;
  robot: {
    appName: string;
    chooseTitle: string;
    chooseSubtitle: string;
    boy: string;
    girl: string;
    /** What each robot answers (Cara: Chemistry; Mira: Budget 2027 and Eastern Province tourism). */
    boyTagline: string;
    girlTagline: string;
    select: string;
    chooseFooter: string;
    signOut: string;
    signOutConfirm: string;
    switchRobot: string;
    rotate: string;
    companion: string;
    listeningMode: string;
    ready: string;
    standby: string;
    /** Under the microphone button: idle, recording (the button is then a stop button), answer playing. */
    micSpeak: string;
    micStop: string;
    micInterrupt: string;
    recording: string;
    processing: string;
    speakingHint: string;
    errorHint: string;
  };
};

const en: Dict = {
  states: {
    inactive: "Voice assistant is off",
    starting: "Starting…",
    waiting_wake: "Say “{wake}”",
    wake_detected: "Hello!",
    paused: "Paused",
    idle: "Ready",
    listening: "Listening…",
    uploading: "Sending…",
    transcribing: "Understanding…",
    thinking: "Thinking…",
    generating_audio: "Preparing my answer…",
    speaking: "Speaking…",
    completed: "Done",
    error: "Something went wrong",
  },
  queued: (n) => `Waiting — ${n} ahead of you`,
  hints: {
    tapToSpeak: "Tap the microphone and speak",
    tapToStop: "Tap again when you finish",
    micOn: "Microphone on",
    sayWake: "Say “{wake}”, then ask your question",
    tapToAsk: "Tap to ask",
    enable: "Enable Voice Assistant",
    enableNote: "The microphone stays on while this page is open. Listening for “{wake}” happens only on this tablet; only your question is sent.",
    resume: "Tap to resume",
    micWake: "Mic on · listening for “{wake}” on this tablet",
    micRecording: "Recording your question",
  },
  actions: { speak: "Speak", stop: "Stop recording", replay: "Replay answer", interrupt: "Stop speaking", retry: "Try again", dismiss: "Dismiss" },
  status: { online: "Online", offline: "Offline", connecting: "Connecting", unpaired: "Not paired", simulation: "Simulation" },
  pairing: {
    title: "Pair this tablet",
    help: "Open the pairing link from the operator, or enter the tablet ID and pairing code.",
    tabletId: "Tablet ID",
    code: "Pairing code",
    submit: "Pair",
    failed: "Pairing failed. Check the tablet ID and code.",
  },
  you: "You",
  assistant: "Assistant",
  autoLanguage: "Auto",
  detected: "Detected",
  errors: {
    kws_unavailable: "“{wake}” detection can't run on this device. Tap the microphone to ask.",
    kws_failed: "“{wake}” detection stopped. Restarting it…",
    mic_lost: "The microphone stopped. Tap to resume.",
    paused_hidden: "The microphone paused because the page was hidden or the screen locked. Tap to resume.",
    no_question: "I didn't hear a question. Say “{wake}” again.",
    mic_denied: "Microphone permission was denied. Allow it in the browser settings, then try again.",
    mic_unavailable: "No microphone was found on this device.",
    insecure_context: "The microphone needs a secure (HTTPS) connection to this server.",
    recorder_unsupported: "This browser cannot record audio.",
    no_speech: "I didn't hear anything. Tap the microphone and speak.",
    too_short: "That was too short. Hold on a moment longer and speak.",
    server_unavailable: "The assistant server is not reachable.",
    upload_failed: "Your question could not be sent.",
    timeout: "The answer took too long.",
    playback_blocked: "Tap 'Try again' to play the answer.",
    playback_failed: "The answer could not be played.",
    not_ready: "The assistant isn't fully set up yet.",
    rate_limited: "Too many questions at once. Please wait a moment.",
    busy: "The assistant is busy. Please try again shortly.",
    audio_too_large: "That recording was too long.",
    unsupported_audio: "This recording format isn't supported.",
    unauthorized: "The connection to the server was reset. Please try again.",
    interrupted: "The server restarted. Please try again.",
    audio_too_short: "That was too short. Please speak again.",
    audio_too_long: "That recording was too long.",
    unreadable_audio: "The recording could not be read. Please try again.",
    empty_audio: "The recording was empty. Please speak again.",
    stt_unavailable: "Speech recognition is not available right now.",
    stt_failed: "I couldn't understand the recording. Please try again.",
    llm_unavailable: "The assistant is not available right now.",
    llm_failed: "I couldn't come up with an answer. Please try again.",
    llm_timeout: "Thinking took too long. Please try again.",
    tts_unavailable: "Voice output is not available right now.",
    tts_failed: "The answer could not be spoken.",
    input_missing: "The recording is no longer available. Please speak again.",
    internal_error: "Something went wrong. Please try again.",
    unknown: "Something went wrong. Please try again.",
  },
  robot: {
    appName: "AI ROBOT ASSISTANT",
    chooseTitle: "Choose Your Robot Assistant",
    chooseSubtitle: "Who would you like to talk to today?",
    boy: "Cara",
    girl: "Mira",
    boyTagline: "Ask me about Chemistry.",
    girlTagline: "Ask me about the 2027 Budget and Eastern Province tourism.",
    select: "Select",
    chooseFooter: "TAP A CHARACTER TO BEGIN VOICE SESSION",
    signOut: "Sign Out",
    signOutConfirm: "Sign out this device? It will need its tablet ID and code to connect again.",
    switchRobot: "Switch robot",
    rotate: "Rotate screen",
    companion: "EDUCATIONAL ASSISTANT",
    listeningMode: "LISTENING MODE",
    ready: "Ready to talk",
    standby: "MICROPHONE STANDBY • TAP TO SPEAK",
    micSpeak: "TAP TO SPEAK",
    micStop: "TAP TO STOP",
    micInterrupt: "TAP TO INTERRUPT",
    recording: "RECORDING ACTIVE • SPEAK NATURALLY",
    processing: "WORKING ON YOUR QUESTION",
    speakingHint: "TAP MIC TO INTERRUPT",
    errorHint: "CHECK MICROPHONE PERMISSIONS OR NETWORK CONNECTION",
  },
};

const ta: Dict = {
  states: {
    inactive: "குரல் உதவியாளர் அணைக்கப்பட்டுள்ளது",
    starting: "தொடங்குகிறது…",
    waiting_wake: "“{wake}” என்று சொல்லுங்கள்",
    wake_detected: "வணக்கம்!",
    paused: "இடைநிறுத்தப்பட்டது",
    idle: "தயார்",
    listening: "கேட்கிறேன்…",
    uploading: "அனுப்புகிறேன்…",
    transcribing: "புரிந்துகொள்கிறேன்…",
    thinking: "யோசிக்கிறேன்…",
    generating_audio: "பதிலைத் தயாரிக்கிறேன்…",
    speaking: "பேசுகிறேன்…",
    completed: "முடிந்தது",
    error: "ஏதோ தவறு நடந்தது",
  },
  queued: (n) => `காத்திருக்கவும் — உங்களுக்கு முன் ${n}`,
  hints: {
    tapToSpeak: "மைக்கைத் தொட்டுப் பேசுங்கள்",
    tapToStop: "முடிந்ததும் மீண்டும் தொடுங்கள்",
    micOn: "மைக் இயக்கத்தில்",
    sayWake: "“{wake}” என்று சொல்லி, பிறகு உங்கள் கேள்வியைக் கேளுங்கள்",
    tapToAsk: "கேட்க தட்டவும்",
    enable: "குரல் உதவியாளரை இயக்கு",
    enableNote: "இந்தப் பக்கம் திறந்திருக்கும் வரை மைக் இயக்கத்தில் இருக்கும். “{wake}” என்பதைக் கேட்பது இந்த டேப்லெட்டிலேயே நடக்கும்; உங்கள் கேள்வி மட்டுமே அனுப்பப்படும்.",
    resume: "தொடர தொடுங்கள்",
    micWake: "மைக் இயக்கத்தில் · இந்த டேப்லெட்டில் “{wake}” க்காகக் காத்திருக்கிறது",
    micRecording: "உங்கள் கேள்வியைப் பதிவு செய்கிறேன்",
  },
  actions: { speak: "பேசு", stop: "பதிவை நிறுத்து", replay: "மீண்டும் கேள்", interrupt: "பேச்சை நிறுத்து", retry: "மீண்டும் முயற்சி", dismiss: "மூடு" },
  status: { online: "இணைப்பில்", offline: "இணைப்பில்லை", connecting: "இணைக்கிறது", unpaired: "இணைக்கப்படவில்லை", simulation: "சோதனை" },
  pairing: {
    title: "இந்த டேப்லெட்டை இணைக்கவும்",
    help: "இயக்குநர் தந்த இணைப்பைத் திறக்கவும், அல்லது டேப்லெட் ID மற்றும் இணைப்புக் குறியீட்டை உள்ளிடவும்.",
    tabletId: "டேப்லெட் ID",
    code: "இணைப்புக் குறியீடு",
    submit: "இணை",
    failed: "இணைப்பு தோல்வியடைந்தது. ID மற்றும் குறியீட்டைச் சரிபார்க்கவும்.",
  },
  you: "நீங்கள்",
  assistant: "உதவியாளர்",
  autoLanguage: "தானியங்கு",
  detected: "கண்டறிந்தது",
  errors: {
    kws_unavailable: "இந்தச் சாதனத்தில் “{wake}” கண்டறிதல் இயங்காது. மைக்கைத் தொட்டுக் கேளுங்கள்.",
    kws_failed: "“{wake}” கண்டறிதல் நின்றுவிட்டது. மீண்டும் தொடங்குகிறேன்…",
    mic_lost: "மைக் நின்றுவிட்டது. தொடர தொடுங்கள்.",
    paused_hidden: "பக்கம் மறைக்கப்பட்டதால் அல்லது திரை பூட்டப்பட்டதால் மைக் நிறுத்தப்பட்டது. தொடர தொடுங்கள்.",
    no_question: "கேள்வி எதுவும் கேட்கவில்லை. மீண்டும் “{wake}” என்று சொல்லுங்கள்.",
    mic_denied: "மைக் அனுமதி மறுக்கப்பட்டது. உலாவி அமைப்புகளில் அனுமதித்து மீண்டும் முயலவும்.",
    mic_unavailable: "இந்தச் சாதனத்தில் மைக் இல்லை.",
    insecure_context: "மைக்கிற்கு பாதுகாப்பான (HTTPS) இணைப்பு தேவை.",
    recorder_unsupported: "இந்த உலாவியால் ஒலியைப் பதிவு செய்ய முடியாது.",
    no_speech: "எதுவும் கேட்கவில்லை. மைக்கைத் தொட்டுப் பேசுங்கள்.",
    too_short: "மிகக் குறுகியது. சற்று நேரம் பேசுங்கள்.",
    server_unavailable: "உதவியாளர் சேவையகத்தை அணுக முடியவில்லை.",
    upload_failed: "உங்கள் கேள்வியை அனுப்ப முடியவில்லை.",
    timeout: "பதில் வர அதிக நேரம் ஆனது.",
    playback_blocked: "பதிலைக் கேட்க 'மீண்டும் முயற்சி' தொடுங்கள்.",
    playback_failed: "பதிலை இயக்க முடியவில்லை.",
    not_ready: "உதவியாளர் இன்னும் முழுமையாக அமைக்கப்படவில்லை.",
    rate_limited: "அதிகமான கேள்விகள். சற்று காத்திருக்கவும்.",
    busy: "உதவியாளர் பணியில் உள்ளார். சிறிது நேரத்தில் மீண்டும் முயலவும்.",
    audio_too_large: "பதிவு மிக நீளமாக உள்ளது.",
    unsupported_audio: "இந்தப் பதிவு வடிவம் ஆதரிக்கப்படவில்லை.",
    unauthorized: "சேவையக இணைப்பு மீட்டமைக்கப்பட்டது. மீண்டும் முயலவும்.",
    interrupted: "சேவையகம் மறுதொடக்கம் செய்யப்பட்டது. மீண்டும் முயலவும்.",
    audio_too_short: "மிகக் குறுகியது. மீண்டும் பேசுங்கள்.",
    audio_too_long: "பதிவு மிக நீளமாக உள்ளது.",
    unreadable_audio: "பதிவைப் படிக்க முடியவில்லை. மீண்டும் முயற்சிக்கவும்.",
    empty_audio: "பதிவு காலியாக உள்ளது. மீண்டும் பேசுங்கள்.",
    stt_unavailable: "பேச்சு அறிதல் இப்போது கிடைக்கவில்லை.",
    stt_failed: "உங்கள் பேச்சைப் புரிந்துகொள்ள முடியவில்லை. மீண்டும் முயற்சிக்கவும்.",
    llm_unavailable: "உதவியாளர் இப்போது கிடைக்கவில்லை.",
    llm_failed: "பதில் தர முடியவில்லை. மீண்டும் முயற்சிக்கவும்.",
    llm_timeout: "யோசிக்க அதிக நேரம் ஆனது. மீண்டும் முயற்சிக்கவும்.",
    tts_unavailable: "குரல் வெளியீடு இப்போது கிடைக்கவில்லை.",
    tts_failed: "பதிலைப் பேச முடியவில்லை.",
    input_missing: "பதிவு இனி கிடைக்கவில்லை. மீண்டும் பேசுங்கள்.",
    internal_error: "ஏதோ தவறு நடந்தது. மீண்டும் முயற்சிக்கவும்.",
    unknown: "ஏதோ தவறு நடந்தது. மீண்டும் முயலவும்.",
  },
  robot: {
    appName: "AI ரோபோ உதவியாளர்",
    chooseTitle: "உங்கள் ரோபோ உதவியாளரைத் தேர்ந்தெடுக்கவும்",
    chooseSubtitle: "இன்று யாருடன் பேச விரும்புகிறீர்கள்?",
    boy: "Cara",
    girl: "Mira",
    boyTagline: "வேதியியல் பற்றி என்னிடம் கேளுங்கள்.",
    girlTagline: "2027 வரவு செலவுத் திட்டம், கிழக்கு மாகாணச் சுற்றுலா பற்றி என்னிடம் கேளுங்கள்.",
    select: "தேர்ந்தெடு",
    chooseFooter: "குரல் உரையாடலைத் தொடங்க ஒரு ரோபோவைத் தட்டவும்",
    signOut: "வெளியேறு",
    signOutConfirm: "இந்தச் சாதனத்திலிருந்து வெளியேறவா? மீண்டும் இணைக்க டேப்லெட் ID மற்றும் குறியீடு தேவைப்படும்.",
    switchRobot: "ரோபோவை மாற்று",
    rotate: "திரையைச் சுழற்று",
    companion: "கல்வி உதவியாளர்",
    listeningMode: "கேட்கும் நிலை",
    ready: "பேசத் தயார்",
    standby: "மைக் தயார் • பேச தட்டவும்",
    micSpeak: "பேச தட்டவும்",
    micStop: "நிறுத்த தட்டவும்",
    micInterrupt: "இடைமறிக்க தட்டவும்",
    recording: "பதிவு நடக்கிறது • இயல்பாகப் பேசுங்கள்",
    processing: "உங்கள் கேள்விக்குப் பதில் தயாராகிறது",
    speakingHint: "இடைமறிக்க மைக்கைத் தட்டவும்",
    errorHint: "மைக் அனுமதி அல்லது நெட்வொர்க் இணைப்பைச் சரிபார்க்கவும்",
  },
};

const si: Dict = {
  states: {
    inactive: "හඬ සහායකය අක්‍රියයි",
    starting: "ආරම්භ වෙමින්…",
    waiting_wake: "“{wake}” කියන්න",
    wake_detected: "ආයුබෝවන්!",
    paused: "විරාමයි",
    idle: "සූදානම්",
    listening: "සවන් දෙමින්…",
    uploading: "යවමින්…",
    transcribing: "තේරුම් ගනිමින්…",
    thinking: "සිතමින්…",
    generating_audio: "පිළිතුර සකසමින්…",
    speaking: "කතා කරමින්…",
    completed: "අවසන්",
    error: "යමක් වැරදුණා",
  },
  queued: (n) => `රැඳී සිටින්න — ඔබට පෙර ${n}`,
  hints: {
    tapToSpeak: "මයික්‍රොෆෝනය ස්පර්ශ කර කතා කරන්න",
    tapToStop: "අවසන් වූ පසු නැවත ස්පර්ශ කරන්න",
    micOn: "මයික්‍රොෆෝනය ක්‍රියාත්මකයි",
    sayWake: "“{wake}” කියා, ඉන්පසු ඔබේ ප්‍රශ්නය අසන්න",
    tapToAsk: "ඇසීමට තට්ටු කරන්න",
    enable: "හඬ සහායකය සක්‍රිය කරන්න",
    enableNote: "මෙම පිටුව විවෘතව ඇති තාක් මයික්‍රොෆෝනය ක්‍රියාත්මකයි. “{wake}” සඳහා සවන් දීම මෙම ටැබ්ලටයේ පමණක් සිදු වේ; යවනු ලබන්නේ ඔබේ ප්‍රශ්නය පමණි.",
    resume: "නැවත ආරම්භ කිරීමට ස්පර්ශ කරන්න",
    micWake: "මයික් ක්‍රියාත්මකයි · මෙම ටැබ්ලටයේ “{wake}” සඳහා සවන් දෙයි",
    micRecording: "ඔබේ ප්‍රශ්නය පටිගත කරමින්",
  },
  actions: { speak: "කතා කරන්න", stop: "පටිගත කිරීම නවත්වන්න", replay: "නැවත අසන්න", interrupt: "කතාව නවත්වන්න", retry: "නැවත උත්සාහ කරන්න", dismiss: "වසන්න" },
  status: { online: "සම්බන්ධයි", offline: "සම්බන්ධ නැත", connecting: "සම්බන්ධ වෙමින්", unpaired: "යුගල කර නැත", simulation: "පරීක්ෂණ" },
  pairing: {
    title: "මෙම ටැබ්ලටය යුගල කරන්න",
    help: "ක්‍රියාකරු ලබා දුන් යුගල කිරීමේ සබැඳිය විවෘත කරන්න, නැතහොත් ටැබ්ලට් ID සහ යුගල කේතය ඇතුළත් කරන්න.",
    tabletId: "ටැබ්ලට් ID",
    code: "යුගල කේතය",
    submit: "යුගල කරන්න",
    failed: "යුගල කිරීම අසාර්ථකයි. ID සහ කේතය පරීක්ෂා කරන්න.",
  },
  you: "ඔබ",
  assistant: "සහායක",
  autoLanguage: "ස්වයංක්‍රීය",
  detected: "හඳුනාගත්",
  errors: {
    kws_unavailable: "මෙම උපාංගයේ “{wake}” හඳුනාගැනීම ක්‍රියා නොකරයි. මයික්‍රොෆෝනය ස්පර්ශ කර අසන්න.",
    kws_failed: "“{wake}” හඳුනාගැනීම නතර විය. නැවත ආරම්භ කරමින්…",
    mic_lost: "මයික්‍රොෆෝනය නතර විය. නැවත ආරම්භ කිරීමට ස්පර්ශ කරන්න.",
    paused_hidden: "පිටුව සැඟවුණු නිසා හෝ තිරය අගුළු දැමූ නිසා මයික්‍රොෆෝනය නතර විය. නැවත ආරම්භ කිරීමට ස්පර්ශ කරන්න.",
    no_question: "ප්‍රශ්නයක් ඇසුණේ නැත. නැවත “{wake}” කියන්න.",
    mic_denied: "මයික්‍රොෆෝන අවසරය ප්‍රතික්ෂේප විය. බ්‍රවුසර සැකසුම් තුළ අවසර දී නැවත උත්සාහ කරන්න.",
    mic_unavailable: "මෙම උපාංගයේ මයික්‍රොෆෝනයක් නැත.",
    insecure_context: "මයික්‍රොෆෝනයට ආරක්ෂිත (HTTPS) සම්බන්ධතාවයක් අවශ්‍යයි.",
    recorder_unsupported: "මෙම බ්‍රවුසරයට ශබ්දය පටිගත කළ නොහැක.",
    no_speech: "කිසිවක් ඇසුණේ නැත. මයික්‍රොෆෝනය ස්පර්ශ කර කතා කරන්න.",
    too_short: "ඉතා කෙටියි. මඳ වේලාවක් කතා කරන්න.",
    server_unavailable: "සහායක සේවාදායකයට සම්බන්ධ විය නොහැක.",
    upload_failed: "ඔබගේ ප්‍රශ්නය යැවිය නොහැකි විය.",
    timeout: "පිළිතුරට වැඩි කාලයක් ගත විය.",
    playback_blocked: "පිළිතුර ඇසීමට 'නැවත උත්සාහ කරන්න' ස්පර්ශ කරන්න.",
    playback_failed: "පිළිතුර වාදනය කළ නොහැකි විය.",
    not_ready: "සහායක තවමත් සම්පූර්ණයෙන් සකසා නැත.",
    rate_limited: "ප්‍රශ්න වැඩියි. මඳක් රැඳී සිටින්න.",
    busy: "සහායක කාර්යබහුලයි. ටික වේලාවකින් නැවත උත්සාහ කරන්න.",
    audio_too_large: "පටිගත කිරීම ඉතා දිගයි.",
    unsupported_audio: "මෙම පටිගත කිරීමේ ආකෘතියට සහාය නොදක්වයි.",
    unauthorized: "සේවාදායක සම්බන්ධතාවය යළි පිහිටුවිණි. නැවත උත්සාහ කරන්න.",
    interrupted: "සේවාදායකය නැවත ආරම්භ විය. නැවත උත්සාහ කරන්න.",
    audio_too_short: "ඉතා කෙටියි. නැවත කතා කරන්න.",
    audio_too_long: "පටිගත කිරීම ඉතා දිගයි.",
    unreadable_audio: "පටිගත කිරීම කියවිය නොහැක. නැවත උත්සාහ කරන්න.",
    empty_audio: "පටිගත කිරීම හිස්ය. නැවත කතා කරන්න.",
    stt_unavailable: "කථන හඳුනාගැනීම දැන් ලබා ගත නොහැක.",
    stt_failed: "ඔබ කී දේ තේරුම් ගත නොහැකි විය. නැවත උත්සාහ කරන්න.",
    llm_unavailable: "සහායක දැන් ලබා ගත නොහැක.",
    llm_failed: "පිළිතුරක් දිය නොහැකි විය. නැවත උත්සාහ කරන්න.",
    llm_timeout: "සිතීමට වැඩි කාලයක් ගත විය. නැවත උත්සාහ කරන්න.",
    tts_unavailable: "හඬ ප්‍රතිදානය දැන් ලබා ගත නොහැක.",
    tts_failed: "පිළිතුර කතා කළ නොහැකි විය.",
    input_missing: "පටිගත කිරීම තවදුරටත් නැත. නැවත කතා කරන්න.",
    internal_error: "යමක් වැරදුණා. නැවත උත්සාහ කරන්න.",
    unknown: "යමක් වැරදුණා. නැවත උත්සාහ කරන්න.",
  },
  robot: {
    appName: "AI රොබෝ සහායක",
    chooseTitle: "ඔබේ රොබෝ සහායකයා තෝරන්න",
    chooseSubtitle: "අද ඔබ කතා කිරීමට කැමති කා සමඟද?",
    boy: "Cara",
    girl: "Mira",
    boyTagline: "රසායන විද්‍යාව ගැන මගෙන් අහන්න.",
    girlTagline: "2027 අයවැය සහ නැගෙනහිර පළාතේ සංචාරක ස්ථාන ගැන මගෙන් අහන්න.",
    select: "තෝරන්න",
    chooseFooter: "හඬ සැසිය ආරම්භ කිරීමට චරිතයක් තට්ටු කරන්න",
    signOut: "ඉවත් වන්න",
    signOutConfirm: "මෙම උපාංගයෙන් ඉවත් වන්නද? නැවත සම්බන්ධ වීමට ටැබ්ලට් ID සහ කේතය අවශ්‍ය වේ.",
    switchRobot: "රොබෝ මාරු කරන්න",
    rotate: "තිරය කරකවන්න",
    companion: "අධ්‍යාපනික සහායිකාව",
    listeningMode: "සවන් දෙන ප්‍රකාරය",
    ready: "කතා කිරීමට සූදානම්",
    standby: "මයික් සූදානම් • කතා කිරීමට තට්ටු කරන්න",
    micSpeak: "කතා කිරීමට තට්ටු කරන්න",
    micStop: "නැවැත්වීමට තට්ටු කරන්න",
    micInterrupt: "බාධා කිරීමට තට්ටු කරන්න",
    recording: "පටිගත වෙමින් • ස්වාභාවිකව කතා කරන්න",
    processing: "ඔබේ ප්‍රශ්නය සකසමින්",
    speakingHint: "බාධා කිරීමට මයික් තට්ටු කරන්න",
    errorHint: "මයික් අවසර හෝ ජාල සම්බන්ධතාවය පරීක්ෂා කරන්න",
  },
};

export const dictionaries: Record<Language, Dict> = { en, ta, si };

export const languageNames: Record<Language, string> = { ta: "தமிழ்", en: "English", si: "සිංහල" };

/** Inserts the configured wake phrase into a translated string. */
export function withWake(text: string): string {
  return text.replaceAll("{wake}", clientConfig.wakePhrase);
}

export function errorText(dict: Dict, code: string, serverMessage?: string): string {
  return withWake(dict.errors[code] ?? serverMessage ?? dict.errors.unknown!);
}
