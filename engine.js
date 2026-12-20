// 우리집 아침 대시보드 — 서버 없이 이 기기 안에서 돌아가는 엔진
// 기록은 이 기기(브라우저)의 localStorage에 저장되고,
// 날씨는 Open-Meteo, 폰 알림은 ntfy로 브라우저에서 바로 보낸다.
(function () {
  "use strict";

  const KEY = "fb.data.v1";
  const RESET_HOUR = 3; // 새벽 3시에 하루가 바뀐다
  const KIDS = [1, 2];
  const MAX_SNACKS = 30;
  const STAGE_LEVELS = [1, 5, 10];
  const SPECIES = {
    fire: { group: "monster", label: "불꽃", stages: ["불씨콩", "화르르", "불꽃대장"] },
    water: { group: "monster", label: "물방울", stages: ["퐁당이", "물보라", "파도대장"] },
    leaf: { group: "monster", label: "새싹", stages: ["새싹콩", "잎사귀", "숲대장"] },
    spark: { group: "monster", label: "번개", stages: ["찌릿콩", "번쩍이", "천둥대장"] },
    wind: { group: "monster", label: "바람", stages: ["솔솔이", "휘잉이", "회오리대장"] },
    star: { group: "monster", label: "별", stages: ["반짝콩", "별똥이", "은하대장"] },
    chick: { group: "animal", label: "병아리", stages: ["아기 병아리", "꼬마 병아리", "멋쟁이 닭"] },
    cat: { group: "animal", label: "고양이", stages: ["아기 고양이", "꼬마 고양이", "대장 고양이"] },
    puppy: { group: "animal", label: "강아지", stages: ["아기 강아지", "꼬마 강아지", "대장 멍멍이"] },
    bunny: { group: "animal", label: "토끼", stages: ["아기 토끼", "꼬마 토끼", "대장 토끼"] },
    dino: { group: "animal", label: "공룡", stages: ["아기 공룡", "꼬마 공룡", "대장 공룡"] },
    jelly: { group: "animal", label: "젤리", stages: ["아기 젤리", "말랑 젤리", "왕젤리"] },
  };
  const KID_DEFAULTS = {
    1: { name: "첫째", pet_type: "jelly", pet_name: "말랑이" },
    2: { name: "둘째", pet_type: "chick", pet_name: "삐약이" },
  };
  const DEFAULT_ROUTINES = ["이불 정리하기", "세수 · 양치하기", "아침밥 맛있게 먹기", "외출복 갈아입기", "신발·가방 확인 끝!"];
  const DEFAULT_SUPPLIES = ["물통 챙기기", "손수건 · 휴지", "알림장 · 가방"];
  const CHEER = ["우와! 하나 끝! 🍪+1", "척척 잘하네! 🍪+1", "멋져요, 계속 가 볼까? 🍪+1", "최고야! 👍 🍪+1", "오늘 진짜 부지런하다! 🍪+1"];
  const TAP = ["오늘도 같이 힘내자!", "간지러워요~ 히히", "루틴 하면 🍪 간식이 생겨요!", "네가 최고야! 💛", "오늘 기분 어때?", "나랑 놀아줄 거지?"];
  const HUNGRY = ["배고파요… 루틴 하고 🍪 간식 주세요!", "꼬르륵~ 밥 먹고 싶어요", "놀아주세요~ 심심해요"];
  const KOR_DAYS = "일월화수목금토";

  // ───────── 도우미 ─────────
  const pad = (n) => String(n).padStart(2, "0");
  const ymd = (d) => `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
  const logicalDay = (now = new Date()) => ymd(new Date(now.getTime() - RESET_HOUR * 3600e3));
  const parseDay = (s) => { const [y, m, d] = s.split("-").map(Number); return new Date(y, m - 1, d); };
  const addDays = (d, n) => new Date(d.getFullYear(), d.getMonth(), d.getDate() + n);
  const hhmm = (d = new Date()) => `${pad(d.getHours())}:${pad(d.getMinutes())}`;
  const stamp = (d = new Date()) => `${pad(d.getMonth() + 1)}/${pad(d.getDate())} ${hhmm(d)}`;
  const pick = (a) => a[Math.floor(Math.random() * a.length)];
  const clean = (v, n) => String(v ?? "").replace(/\s+/g, " ").trim().slice(0, n);
  const clamp = (v, lo, hi) => Math.max(lo, Math.min(hi, v));
  const genTopic = () => "family-board-" + [...crypto.getRandomValues(new Uint8Array(6))].map((b) => b.toString(16).padStart(2, "0")).join("");
  class ApiError extends Error { constructor(msg, code = 400) { super(msg); this.code = code; } }

  function josa(word, withFinal, withoutFinal) {
    const w = String(word || "");
    const c = w.charCodeAt(w.length - 1);
    if (!(c >= 0xac00 && c <= 0xd7a3)) return withoutFinal;
    const fin = (c - 0xac00) % 28;
    if (withFinal === "으로" && fin === 8) return withoutFinal;
    return fin ? withFinal : withoutFinal;
  }
  const stageOf = (level) => STAGE_LEVELS.filter((x) => level >= x).length;

  // ───────── 저장 ─────────
  let D = null;
  let storageOk = true;

  function fresh() {
    const d = {
      v: 1, next_id: 1,
      settings: {
        board_title: "우리집 아침 대시보드", place_label: "서울", lat: 37.5665, lon: 126.978,
        custom_outfit: "", parent_pin: "1234", last_reset_day: "",
        notify_enabled: "0", ntfy_server: "https://ntfy.sh", ntfy_topic: genTopic(),
        alert_routine: "1", alert_supply: "1", alert_message: "1", alert_reward: "1", alert_deadline: "1",
        deadline_time: "08:10", deadline_weekdays: "1",
      },
      kids: {}, items: [], messages: [], log: {}, sent: {}, outbox: [], weather: null, weather_at: 0,
    };
    for (const k of KIDS) {
      const def = KID_DEFAULTS[k];
      d.kids[k] = {
        name: def.name, stamps: 0, stamp_goal: 5, reward_name: "책 구입권 📚", vouchers: 0, snacks: 3, bonus_day: "",
        pet: { type: def.pet_type, name: def.pet_name, level: 1, exp: 20, hunger: 80, happy: 85, clean: 90, line: "오늘도 힘차게 시작해 볼까!" },
        pets: {},
      };
      DEFAULT_ROUTINES.forEach((t, i) => d.items.push({ id: d.next_id++, kid: k, kind: "routine", text: t, checked: false, rewarded_on: "", sort: i }));
      DEFAULT_SUPPLIES.forEach((t, i) => d.items.push({ id: d.next_id++, kid: k, kind: "supply", text: t, checked: false, rewarded_on: "", sort: i }));
    }
    d.messages.push({ id: d.next_id++, sender: "엄마", text: "오늘도 좋은 하루 보내자! 각자 준비물 꼭 챙기기 💛", created_at: stamp() });
    return d;
  }

  function load() {
    let raw = null;
    try { raw = localStorage.getItem(KEY); } catch (e) { storageOk = false; }
    let d = null;
    if (raw) { try { d = JSON.parse(raw); } catch (e) { d = null; } }
    D = repair(d || fresh());
    if (!raw) save();
  }

  // 예전 백업이나 빠진 값이 있어도 열리도록 기본값을 채운다
  function repair(d) {
    const base = fresh();
    d.settings = { ...base.settings, ...(d.settings || {}) };
    if (!d.settings.ntfy_topic) d.settings.ntfy_topic = genTopic();
    for (const k of ["items", "messages", "outbox"]) if (!Array.isArray(d[k])) d[k] = [];
    for (const k of ["log", "sent"]) if (!d[k] || typeof d[k] !== "object") d[k] = {};
    if (!d.kids) d.kids = {};
    for (const k of KIDS) {
      const kid = { ...base.kids[k], ...(d.kids[k] || {}) };
      kid.pet = { ...base.kids[k].pet, ...(kid.pet || {}) };
      if (!SPECIES[kid.pet.type]) kid.pet.type = KID_DEFAULTS[k].pet_type;
      if (!kid.pets || typeof kid.pets !== "object") kid.pets = {};
      d.kids[k] = kid;
    }
    d.next_id = Math.max(d.next_id || 1, ...d.items.map((i) => i.id + 1), ...d.messages.map((m) => m.id + 1), 1);
    for (const k of KIDS) syncActivePet(d, k);
    return d;
  }

  function save() {
    try { localStorage.setItem(KEY, JSON.stringify(D)); storageOk = true; } catch (e) { storageOk = false; }
  }

  // 다른 탭에서 바뀌면 다시 읽기
  const changed = () => setTimeout(() => dispatchEvent(new Event("board:changed")), 0);
  addEventListener("storage", (e) => { if (e.key === KEY) { load(); changed(); } });

  // ───────── 하루 / 기록 ─────────
  function maybeDailyReset() {
    const today = logicalDay();
    const s = D.settings;
    if (s.last_reset_day === today) return false;
    if (s.last_reset_day) {
      D.items.forEach((i) => { i.checked = false; });
      s.custom_outfit = "";
      for (const k of KIDS) {
        const p = D.kids[k].pet;
        p.hunger = Math.max(0, p.hunger - 20);
        p.happy = Math.max(0, p.happy - 15);
        p.clean = Math.max(0, p.clean - 15);
        p.line = Math.min(p.hunger, p.happy, p.clean) < 40 ? pick(HUNGRY) : "좋은 아침! 오늘도 루틴 시작해 볼까? ☀️";
      }
      const cutoff = Date.now() - 30 * 864e5;
      for (const [key, t] of Object.entries(D.sent)) if (t < cutoff) delete D.sent[key];
      const oldest = ymd(addDays(new Date(), -400));
      for (const key of Object.keys(D.log)) if (key.split("|")[0] < oldest) delete D.log[key];
    }
    s.last_reset_day = today;
    KIDS.forEach(updateLog);
    return true;
  }

  function updateLog(kid) {
    const today = logicalDay();
    const mine = D.items.filter((i) => i.kid === kid);
    const r = mine.filter((i) => i.kind === "routine");
    const sp = mine.filter((i) => i.kind === "supply");
    const key = `${today}|${kid}`;
    const prev = D.log[key] || {};
    const rd = r.filter((i) => i.checked).length;
    let doneAt = prev.done_at || null;
    if (!doneAt && r.length > 0 && rd >= r.length) doneAt = hhmm();
    D.log[key] = { rd, rt: r.length, sd: sp.filter((i) => i.checked).length, st: sp.length, done_at: doneAt };
  }

  const fullDay = (kid, d) => { const r = D.log[`${ymd(d)}|${kid}`]; return !!r && r.rt > 0 && r.rd >= r.rt; };

  function calcStreak(kid) {
    let d = parseDay(logicalDay());
    if (!fullDay(kid, d)) d = addDays(d, -1);
    let n = 0;
    while (fullDay(kid, d) && n < 400) { n++; d = addDays(d, -1); }
    return n;
  }

  function weekStrip(kid) {
    const today = parseDay(logicalDay());
    const out = [];
    for (let i = 6; i >= 0; i--) {
      const d = addDays(today, -i);
      const r = D.log[`${ymd(d)}|${kid}`];
      const status = r && r.rt > 0 && r.rd >= r.rt ? "done" : r && r.rd > 0 ? "part" : "none";
      out.push({ day: ymd(d), label: KOR_DAYS[d.getDay()], status, is_today: i === 0 });
    }
    return out;
  }

  // ───────── 날씨 ─────────
  const WMO = {
    0: ["맑음", "☀️"], 1: ["대체로 맑음", "🌤️"], 2: ["구름 조금", "⛅"], 3: ["흐림", "☁️"], 45: ["안개", "🌫️"], 48: ["안개", "🌫️"],
    51: ["이슬비", "🌦️"], 53: ["이슬비", "🌦️"], 55: ["이슬비", "🌦️"], 56: ["어는 비", "🌧️"], 57: ["어는 비", "🌧️"],
    61: ["비", "🌧️"], 63: ["비", "🌧️"], 65: ["강한 비", "🌧️"], 66: ["어는 비", "🌧️"], 67: ["어는 비", "🌧️"],
    71: ["눈", "🌨️"], 73: ["눈", "🌨️"], 75: ["많은 눈", "❄️"], 77: ["싸락눈", "🌨️"],
    80: ["소나기", "🌦️"], 81: ["소나기", "🌧️"], 82: ["강한 소나기", "⛈️"], 85: ["눈 소나기", "🌨️"], 86: ["눈 소나기", "❄️"],
    95: ["뇌우", "⛈️"], 96: ["뇌우 · 우박", "⛈️"], 99: ["뇌우 · 우박", "⛈️"],
  };
  function pmGrade(v, kind) {
    if (v == null) return "";
    const c = kind === "pm10" ? [30, 80, 150] : [15, 35, 75];
    return v <= c[0] ? "좋음" : v <= c[1] ? "보통" : v <= c[2] ? "나쁨" : "매우나쁨";
  }
  async function getJson(url) {
    const ctrl = new AbortController();
    const t = setTimeout(() => ctrl.abort(), 10000);
    try {
      const r = await fetch(url, { signal: ctrl.signal, cache: "no-store" });
      if (!r.ok) throw new Error("HTTP " + r.status);
      return await r.json();
    } finally { clearTimeout(t); }
  }
  let weatherBusy = null;
  function refreshWeather() {
    if (weatherBusy) return weatherBusy;
    weatherBusy = (async () => {
      const { lat, lon } = D.settings;
      const q = (o) => new URLSearchParams({ latitude: lat, longitude: lon, timezone: "Asia/Seoul", ...o }).toString();
      try {
        const f = await getJson("https://api.open-meteo.com/v1/forecast?" + q({
          current: "temperature_2m,apparent_temperature,weather_code,is_day",
          daily: "temperature_2m_max,temperature_2m_min,precipitation_probability_max,weather_code",
          forecast_days: 1,
        }));
        let pm10 = null, pm25 = null;
        try {
          const aq = await getJson("https://air-quality-api.open-meteo.com/v1/air-quality?" + q({ current: "pm10,pm2_5" }));
          pm10 = aq.current?.pm10 ?? null;
          pm25 = aq.current?.pm2_5 ?? null;
        } catch (e) { /* 미세먼지는 없어도 된다 */ }
        const cur = f.current || {}, daily = f.daily || {};
        const code = Number(cur.weather_code || 0);
        const dayCode = Number((daily.weather_code || [code])[0] ?? code);
        let [label, icon] = WMO[code] || ["날씨", "🌡️"];
        if (code === 0 && cur.is_day === 0) icon = "🌙";
        const rnd = (v) => (v == null ? null : Math.round(v));
        D.weather = {
          code, day_code: dayCode, label, icon,
          temp_c: rnd(cur.temperature_2m), feels_like_c: rnd(cur.apparent_temperature),
          high_c: rnd((daily.temperature_2m_max || [null])[0]), low_c: rnd((daily.temperature_2m_min || [null])[0]),
          precip_chance: rnd((daily.precipitation_probability_max || [0])[0]) || 0,
          pm10: rnd(pm10), pm25: rnd(pm25), pm10_grade: pmGrade(pm10, "pm10"), pm25_grade: pmGrade(pm25, "pm25"),
        };
        D.weather_at = Date.now();
        save();
        changed();
        return true;
      } catch (e) {
        return false;
      } finally { weatherBusy = null; }
    })();
    return weatherBusy;
  }
  const weatherStale = () => !D.weather || Date.now() - (D.weather_at || 0) > 30 * 60e3;

  function recommendOutfit(w) {
    if (!w) return { main: "날씨를 확인하고 겉옷을 챙겨요", tips: [] };
    const low = w.low_c, high = w.high_c;
    const ref = low != null && high != null ? Math.round((low + high) / 2) : w.temp_c;
    let main;
    if (ref == null) main = "가벼운 겉옷 챙기기";
    else if (ref <= 4) main = "두꺼운 패딩 · 목도리 · 장갑 🧤";
    else if (ref <= 8) main = "패딩이나 두꺼운 코트 · 기모 옷";
    else if (ref <= 11) main = "점퍼 · 니트 · 겹쳐 입기";
    else if (ref <= 16) main = "자켓이나 가디건 · 긴팔";
    else if (ref <= 19) main = "얇은 가디건 · 맨투맨";
    else if (ref <= 22) main = "긴팔 티셔츠 · 얇은 겉옷";
    else if (ref <= 27) main = "반팔 · 얇은 바지";
    else main = "반팔 · 반바지 · 모자 🧢 · 물 많이";
    const tips = [];
    const codes = [w.code, w.day_code];
    const has = (list) => codes.some((c) => list.includes(c));
    if (low != null && high != null && high - low >= 10) tips.push("일교차 커요 · 겉옷 하나 더");
    if ((w.precip_chance || 0) >= 40 || has([51, 53, 55, 56, 57, 61, 63, 65, 66, 67, 80, 81, 82, 95, 96, 99])) tips.push("우산 꼭 ☂️");
    if (has([71, 73, 75, 77, 85, 86])) tips.push("미끄럼 주의 · 방수 신발 ❄️");
    if (["나쁨", "매우나쁨"].includes(w.pm10_grade) || ["나쁨", "매우나쁨"].includes(w.pm25_grade)) tips.push("마스크 챙기기 😷");
    return { main, tips };
  }

  // ───────── 폰 알림 (ntfy) ─────────
  async function sendNtfy(job) {
    // Content-Type을 붙이지 않으면 브라우저가 사전 요청 없이 보낸다. ntfy는 본문 JSON을 읽는다.
    const r = await fetch((job.server || "https://ntfy.sh").replace(/\/+$/, ""), {
      method: "POST",
      body: JSON.stringify({ topic: job.topic, title: job.title, message: job.message, tags: job.tags || [], priority: job.priority || 3 }),
    });
    if (!r.ok) throw new Error("HTTP " + r.status);
  }

  function queueAlert(toggle, title, message, tags, priority = 3, dedupe = null) {
    const s = D.settings;
    if (s.notify_enabled !== "1" || !s.ntfy_topic) return;
    if (toggle && s[toggle] !== "1") return;
    if (dedupe) {
      if (D.sent[dedupe]) return;
      D.sent[dedupe] = Date.now();
    }
    D.outbox.push({ server: s.ntfy_server, topic: s.ntfy_topic, title, message, tags, priority, at: Date.now() });
    if (D.outbox.length > 30) D.outbox = D.outbox.slice(-30);
    setTimeout(flushOutbox, 0);
  }

  let flushing = false;
  async function flushOutbox() {
    if (flushing || !D.outbox.length) return;
    flushing = true;
    try {
      // 6시간 넘게 못 보낸 알림은 버린다 (지난 소식이 한꺼번에 오지 않게)
      D.outbox = D.outbox.filter((j) => Date.now() - j.at < 6 * 3600e3);
      while (D.outbox.length) {
        const job = D.outbox[0];
        try { await sendNtfy(job); } catch (e) { break; }
        D.outbox.shift();
        save();
      }
    } finally { flushing = false; save(); }
  }

  function checkDeadline() {
    const s = D.settings;
    if (s.notify_enabled !== "1" || s.alert_deadline !== "1") return;
    const now = new Date();
    if (s.deadline_weekdays === "1" && (now.getDay() === 0 || now.getDay() === 6)) return;
    const m = /^(\d{1,2}):(\d{2})$/.exec(s.deadline_time || "");
    if (!m) return;
    const dl = new Date(now.getFullYear(), now.getMonth(), now.getDate(), Number(m[1]), Number(m[2]));
    if (!(now >= dl && now - dl < 60 * 60e3)) return;
    const key = `${logicalDay()}:deadline`;
    if (D.sent[key]) return;
    const lines = [];
    let anyLeft = false;
    for (const k of KIDS) {
      const left = D.items.filter((i) => i.kid === k && !i.checked)
        .sort((a, b) => (a.kind === b.kind ? a.sort - b.sort || a.id - b.id : a.kind === "routine" ? -1 : 1)).map((i) => i.text);
      const name = D.kids[k].name;
      if (left.length) {
        anyLeft = true;
        lines.push(`${name}: ${left.slice(0, 4).join(", ")}${left.length > 4 ? ` 외 ${left.length - 4}개` : ""}`);
      } else lines.push(`${name}: 모두 완료 ✅`);
    }
    if (anyLeft) queueAlert("alert_deadline", `⏰ ${s.deadline_time} 아직 남은 준비가 있어요`, lines.join("\n"), ["alarm_clock"], 4, key);
    else D.sent[key] = Date.now();
    save();
  }

  // ───────── 펫 ─────────
  function syncActivePet(d, kid) {
    const k = d.kids[kid];
    const p = k.pet;
    const prev = k.pets[p.type] || {};
    k.pets[p.type] = { level: p.level, exp: p.exp, name: p.name || SPECIES[p.type].stages[0], best: Math.max(prev.best || 1, stageOf(p.level)) };
  }

  function addExp(kid, gain) {
    const k = D.kids[kid];
    const p = k.pet;
    const before = stageOf(p.level);
    p.exp += gain;
    let leveled = false;
    while (p.exp >= 100) { p.exp -= 100; p.level += 1; leveled = true; }
    const after = stageOf(p.level);
    let line = null;
    if (after > before) {
      const sp = SPECIES[p.type];
      const oldName = sp.stages[before - 1], newName = sp.stages[after - 1];
      const verb = sp.group === "monster" ? "진화" : "성장";
      if (sp.stages.includes(p.name)) p.name = newName;
      line = `✨ ${verb}했어요! 이제 ${newName}${josa(newName, "이에요", "예요")}!`;
      queueAlert("alert_reward", `✨ ${k.name}의 ${oldName} ${verb}!`, `Lv.${p.level} 달성 → ${newName}${josa(newName, "으로", "로")} ${verb}했어요`,
        ["sparkles"], 3, `evolve:${kid}:${p.type}:${after}`);
    } else if (leveled) line = `레벨 ${p.level} 달성! 🎉`;
    if (leveled) syncActivePet(D, kid);
    return line;
  }

  const addSnacks = (kid, n) => { const k = D.kids[kid]; k.snacks = clamp(k.snacks + n, 0, MAX_SNACKS); };

  function switchPet(kid, species) {
    if (!SPECIES[species]) throw new ApiError("없는 친구예요");
    const k = D.kids[kid];
    if (k.pet.type === species) return;
    syncActivePet(D, kid);
    const rec = k.pets[species];
    const level = rec ? Math.max(1, rec.level | 0) : 1;
    k.pet = {
      ...k.pet, type: species, level, exp: rec ? rec.exp | 0 : 0,
      name: (rec && rec.name) || SPECIES[species].stages[stageOf(level) - 1],
      line: rec ? "다시 만나서 반가워요! 💛" : "처음 만나서 반가워요! 잘 부탁해요 💛",
    };
    syncActivePet(D, kid);
  }

  // ───────── 상태 ─────────
  function kidState(kid) {
    const k = D.kids[kid];
    const p = k.pet;
    const items = D.items.filter((i) => i.kid === kid).sort((a, b) => a.sort - b.sort || a.id - b.id);
    const asList = (kind) => items.filter((i) => i.kind === kind).map((i) => ({ id: i.id, text: i.text, checked: !!i.checked }));
    const log = D.log[`${logicalDay()}|${kid}`];
    const dex = {};
    for (const [t, rec] of Object.entries(k.pets)) if (SPECIES[t]) dex[t] = { level: rec.level, best: rec.best || 1 };
    dex[p.type] = { level: p.level, best: Math.max((dex[p.type] || {}).best || 1, stageOf(p.level)) };
    const st = stageOf(p.level);
    return {
      id: kid, name: k.name, routines: asList("routine"), supplies: asList("supply"),
      stamps: k.stamps, stamp_goal: Math.max(1, k.stamp_goal), reward_name: k.reward_name, vouchers: k.vouchers, snacks: k.snacks,
      streak: calcStreak(kid), week: weekStrip(kid), all_done_at: log ? log.done_at : null, dex,
      pet: {
        type: p.type, name: p.name, group: SPECIES[p.type].group, label: SPECIES[p.type].label,
        stage: st, stage_name: SPECIES[p.type].stages[st - 1], next_stage_at: STAGE_LEVELS.find((x) => x > p.level) ?? null,
        level: p.level, exp: p.exp, hunger: p.hunger, happy: p.happy, clean: p.clean, line: p.line,
      },
    };
  }

  function buildState() {
    if (maybeDailyReset()) save();
    const s = D.settings;
    return {
      board_title: s.board_title, today: logicalDay(), place_label: s.place_label,
      weather: D.weather, outfit: recommendOutfit(D.weather), custom_outfit: s.custom_outfit,
      kids: KIDS.map(kidState),
      messages: [...D.messages].sort((a, b) => b.id - a.id).slice(0, 40),
      notify_on: s.notify_enabled === "1",
      catalog: Object.entries(SPECIES).map(([id, v]) => ({ id, ...v })),
      stage_levels: STAGE_LEVELS,
      storage_ok: storageOk,
    };
  }

  // ───────── 요청 처리 (예전 서버 API와 같은 모양) ─────────
  const kidOf = (body) => {
    const k = Number(body && body.kid_id);
    if (!KIDS.includes(k)) throw new ApiError("아이를 찾을 수 없어요");
    return k;
  };
  const ok = (extra = {}) => ({ ok: true, state: buildState(), ...extra });

  const ROUTES = [];
  const route = (method, pattern, parent, fn) => ROUTES.push({ method, rx: new RegExp("^" + pattern + "$"), parent, fn });

  route("GET", "/api/state", false, () => buildState());

  route("POST", "/api/weather/refresh", false, async () => {
    if (!(await refreshWeather())) throw new ApiError("날씨를 불러오지 못했어요. 인터넷 연결을 확인해 주세요", 502);
    return ok();
  });

  route("POST", "/api/toggle", false, (body) => {
    const item = D.items.find((i) => i.id === Number(body.item_id));
    if (!item) throw new ApiError("항목을 찾을 수 없어요", 404);
    const kid = item.kid, k = D.kids[kid], today = logicalDay();
    item.checked = !item.checked;
    if (item.checked && item.rewarded_on !== today) {
      item.rewarded_on = today;
      addSnacks(kid, 1);
      k.pet.line = addExp(kid, item.kind === "routine" ? 10 : 5) || pick(CHEER);
    }
    updateLog(kid);
    if (item.checked) {
      const rows = D.items.filter((i) => i.kid === kid && i.kind === item.kind);
      if (rows.length && rows.every((i) => i.checked)) {
        if (item.kind === "routine") {
          if (k.bonus_day !== today) {
            k.bonus_day = today;
            addSnacks(kid, 2);
            const l = addExp(kid, 20);
            k.pet.line = l && l.includes("✨") ? l : "아침 루틴 완료! 보너스 🍪+2";
          }
          const streak = calcStreak(kid);
          queueAlert("alert_routine", `🎉 ${k.name} 아침 루틴 완료!`, `${hhmm()}에 ${rows.length}개 모두 끝냈어요${streak >= 2 ? ` · 🔥 ${streak}일 연속` : ""}`,
            ["tada"], 3, `${today}:routine:${kid}`);
        } else {
          queueAlert("alert_supply", `🎒 ${k.name} 준비물 다 챙겼어요`, `${hhmm()} · ${rows.length}개 확인 완료`, ["school_satchel"], 3, `${today}:supply:${kid}`);
        }
      }
    }
    return ok();
  });

  route("POST", "/api/pet", false, (body) => {
    const kid = kidOf(body), k = D.kids[kid], p = k.pet;
    if (body.action === "tap") {
      p.line = pick(Math.min(p.hunger, p.happy, p.clean) < 40 ? HUNGRY : TAP);
      return ok();
    }
    const fx = {
      feed: ["냠냠~ 배불러요! 고마워 💛", () => { p.hunger = Math.min(100, p.hunger + 25); p.happy = Math.min(100, p.happy + 5); }],
      play: ["신난다!! 또 놀자 🎈", () => { p.hunger = Math.max(0, p.hunger - 5); p.happy = Math.min(100, p.happy + 25); p.clean = Math.max(0, p.clean - 5); }],
      clean: ["뽀송뽀송 개운해요 ✨", () => { p.happy = Math.min(100, p.happy + 5); p.clean = Math.min(100, p.clean + 30); }],
    }[body.action];
    if (!fx) throw new ApiError("알 수 없는 행동이에요");
    if (k.snacks <= 0) throw new ApiError("🍪 간식이 없어요! 루틴을 하면 간식이 생겨요");
    fx[1]();
    addSnacks(kid, -1);
    p.line = addExp(kid, 5) || fx[0];
    return ok();
  });

  route("POST", "/api/pet/choose", false, (body) => { switchPet(kidOf(body), body.species); return ok(); });

  route("POST", "/api/pet/name", false, (body) => {
    const kid = kidOf(body);
    const name = clean(body.name, 10);
    if (!name) throw new ApiError("이름을 적어 주세요");
    const p = D.kids[kid].pet;
    p.name = name;
    p.line = `내 이름은 ${name}! 마음에 들어요 💛`;
    syncActivePet(D, kid);
    return ok();
  });

  route("POST", "/api/messages", false, (body) => {
    const sender = clean(body.sender, 10) || "가족";
    const text = clean(body.text, 140);
    if (!text) throw new ApiError("메시지를 적어 주세요");
    D.messages.push({ id: D.next_id++, sender, text, created_at: stamp() });
    D.messages = D.messages.sort((a, b) => a.id - b.id).slice(-100);
    queueAlert("alert_message", `💬 ${sender}의 메시지`, text, ["speech_balloon"]);
    return ok();
  });

  route("DELETE", "/api/messages/(\\d+)", false, (body, id) => { D.messages = D.messages.filter((m) => m.id !== Number(id)); return ok(); });

  // ── 부모 전용 ──
  route("POST", "/api/parent/unlock", true, () => ({ ok: true }));

  route("POST", "/api/items", true, (body) => {
    const kid = kidOf(body);
    const kind = body.kind, text = clean(body.text, 40);
    if (!["routine", "supply"].includes(kind) || !text) throw new ApiError("내용을 적어 주세요");
    const same = D.items.filter((i) => i.kid === kid && i.kind === kind);
    if (same.length >= 12) throw new ApiError("항목은 12개까지만 넣을 수 있어요");
    D.items.push({ id: D.next_id++, kid, kind, text, checked: false, rewarded_on: "", sort: Math.max(-1, ...same.map((i) => i.sort)) + 1 });
    updateLog(kid);
    return ok();
  });

  route("DELETE", "/api/items/(\\d+)", true, (body, id) => {
    const item = D.items.find((i) => i.id === Number(id));
    D.items = D.items.filter((i) => i.id !== Number(id));
    if (item) updateLog(item.kid);
    return ok();
  });

  route("POST", "/api/items/reset", true, (body) => {
    const kid = kidOf(body);
    if (!["routine", "supply"].includes(body.kind)) throw new ApiError("잘못된 요청이에요");
    D.items.forEach((i) => { if (i.kid === kid && i.kind === body.kind) i.checked = false; });
    updateLog(kid);
    return ok();
  });

  route("POST", "/api/kid", true, (body) => {
    const kid = kidOf(body), k = D.kids[kid];
    if ("name" in body) {
      const name = clean(body.name, 10);
      if (!name) throw new ApiError("이름을 적어 주세요");
      k.name = name;
    }
    if ("reward_name" in body) { const r = clean(body.reward_name, 30); if (r) k.reward_name = r; }
    if ("stamp_goal" in body) {
      const g = Number(body.stamp_goal);
      if (!Number.isInteger(g)) throw new ApiError("목표는 숫자로 적어 주세요");
      if (g < 3 || g > 10) throw new ApiError("목표는 3~10개 사이로 정해 주세요");
      k.stamp_goal = g;
    }
    if ("pet_type" in body && SPECIES[body.pet_type]) switchPet(kid, body.pet_type);
    return ok();
  });

  route("POST", "/api/stamps", true, (body) => {
    const kid = kidOf(body), k = D.kids[kid];
    const goal = Math.max(1, k.stamp_goal);
    let toast = null;
    if (body.action === "add") {
      k.stamps += 1;
      if (k.stamps >= goal) {
        k.stamps = 0; k.vouchers += 1;
        k.pet.line = "칭찬 도장 완성! 쿠폰이 생겼어요 🎁";
        toast = `🎁 ${k.name} 쿠폰 획득!`;
        queueAlert("alert_reward", `🎁 ${k.name} 쿠폰 획득!`, `칭찬 도장 ${goal}개 완성 → ${k.reward_name} (보유 ${k.vouchers}장)`, ["gift"]);
      } else k.pet.line = `칭찬 도장 쾅! (${k.stamps}/${goal}) ⭐`;
    } else if (body.action === "remove") {
      k.stamps = Math.max(0, k.stamps - 1);
    } else if (body.action === "use_voucher") {
      if (k.vouchers <= 0) throw new ApiError("사용할 쿠폰이 없어요");
      k.vouchers -= 1;
      k.pet.line = "쿠폰 사용 완료! 최고예요 🌟";
      toast = `🎟️ ${k.name} 쿠폰 사용!`;
      queueAlert("alert_reward", `🎟️ ${k.name} 쿠폰 사용`, `${k.reward_name} (남은 쿠폰 ${k.vouchers}장)`, ["ticket"]);
    } else throw new ApiError("잘못된 요청이에요");
    return ok({ toast });
  });

  route("POST", "/api/outfit", true, (body) => { D.settings.custom_outfit = clean(body.custom_outfit, 60); return ok(); });

  const SETTING_KEYS = ["board_title", "place_label", "lat", "lon", "notify_enabled", "ntfy_server", "ntfy_topic",
    "alert_routine", "alert_supply", "alert_message", "alert_reward", "alert_deadline", "deadline_time", "deadline_weekdays"];

  route("GET", "/api/settings", true, () => ({ ok: true, settings: Object.fromEntries(SETTING_KEYS.map((k) => [k, String(D.settings[k] ?? "")])) }));

  route("POST", "/api/settings", true, async (body) => {
    const data = body.settings || {};
    const s = D.settings;
    const next = { ...s };
    for (const k of ["notify_enabled", "alert_routine", "alert_supply", "alert_message", "alert_reward", "alert_deadline", "deadline_weekdays"])
      if (k in data) next[k] = [true, "1", 1, "true"].includes(data[k]) ? "1" : "0";
    if ("deadline_time" in data) {
      if (!/^([01]?\d|2[0-3]):[0-5]\d$/.test(String(data.deadline_time))) throw new ApiError("마감 시각을 다시 확인해 주세요");
      next.deadline_time = String(data.deadline_time);
    }
    if ("ntfy_topic" in data) {
      const t = String(data.ntfy_topic).trim();
      if (!/^[A-Za-z0-9_-]{6,64}$/.test(t)) throw new ApiError("알림 토픽은 영문·숫자·-·_ 로 6자 이상 적어 주세요");
      next.ntfy_topic = t;
    }
    if ("ntfy_server" in data) {
      const sv = String(data.ntfy_server).trim() || "https://ntfy.sh";
      if (!/^https:\/\/[^\s]+$/.test(sv)) throw new ApiError("알림 서버 주소를 다시 확인해 주세요 (https://…)");
      next.ntfy_server = sv;
    }
    for (const [k, n] of [["board_title", 30], ["place_label", 20]]) if (k in data && clean(data[k], n)) next[k] = clean(data[k], n);
    let moved = false;
    for (const [k, lo, hi] of [["lat", -90, 90], ["lon", -180, 180]]) {
      if (!(k in data)) continue;
      const v = Number(data[k]);
      if (!Number.isFinite(v) || String(data[k]).trim() === "") throw new ApiError("위도·경도는 숫자로 적어 주세요");
      if (v < lo || v > hi) throw new ApiError("위도·경도를 다시 확인해 주세요");
      const r = Math.round(v * 1e4) / 1e4;
      if (r !== Number(s[k])) moved = true;
      next[k] = r;
    }
    const pin = String(body.new_pin || "").trim();
    if (pin) {
      if (!/^\d{4}$/.test(pin)) throw new ApiError("비밀번호는 숫자 4자리로 정해 주세요");
      next.parent_pin = pin;
    }
    D.settings = next;
    save();
    if (moved) await refreshWeather();
    return ok();
  });

  route("POST", "/api/notify/test", true, async () => {
    const s = D.settings;
    if (!s.ntfy_topic) throw new ApiError("알림 토픽을 먼저 정해 주세요");
    try {
      await sendNtfy({ server: s.ntfy_server, topic: s.ntfy_topic, title: "🔔 우리집 보드 테스트 알림",
        message: "이 알림이 보이면 연결 성공이에요! 아이들 루틴 소식을 여기로 보내 드릴게요.", tags: ["bell"], priority: 3 });
    } catch (e) {
      throw new ApiError("알림을 보내지 못했어요. 인터넷 연결을 확인해 주세요", 502);
    }
    return { ok: true };
  });

  async function call(method, path, body, pin) {
    if (!D) load();
    for (const r of ROUTES) {
      if (r.method !== method) continue;
      const m = r.rx.exec(path);
      if (!m) continue;
      try {
        if (r.parent && String(pin || "") !== String(D.settings.parent_pin)) throw new ApiError("부모 비밀번호가 필요해요", 403);
        const data = await r.fn(body || {}, ...m.slice(1));
        if (method !== "GET") save();
        return { status: 200, data };
      } catch (e) {
        if (e instanceof ApiError) return { status: e.code, data: { ok: false, error: e.message } };
        console.error(e);
        return { status: 500, data: { ok: false, error: "문제가 생겼어요. 다시 시도해 주세요" } };
      }
    }
    return { status: 404, data: { ok: false, error: "없는 기능이에요" } };
  }

  // ───────── 백업 ─────────
  function exportData() {
    return JSON.stringify({ app: "family-board", exported_at: new Date().toISOString(), data: D }, null, 1);
  }
  function importData(text) {
    let obj;
    try { obj = JSON.parse(text); } catch (e) { throw new Error("백업 파일을 읽지 못했어요"); }
    const d = obj && obj.app === "family-board" ? obj.data : null;
    if (!d || !d.kids || !Array.isArray(d.items)) throw new Error("우리집 보드 백업 파일이 아니에요");
    D = repair(d);
    save();
  }

  // ───────── 주기 작업 (화면이 켜져 있는 동안) ─────────
  function tick() {
    try {
      if (maybeDailyReset()) { save(); changed(); }
      checkDeadline();
      if (weatherStale()) refreshWeather();
      flushOutbox();
    } catch (e) { console.error(e); }
  }

  load();
  tick();
  setInterval(tick, 20000);
  addEventListener("online", tick);
  document.addEventListener("visibilitychange", () => { if (!document.hidden) tick(); });

  window.BoardEngine = { call, exportData, importData, refreshWeather, get storageOk() { return storageOk; } };
})();
