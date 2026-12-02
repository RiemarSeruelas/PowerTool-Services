// Pure legacy usage merge retained from the verified 13.3.1 reference.
const serialized=value=>JSON.stringify(value??null);
function emptyUsage() {
  return {
    totalVisits: 0,
    totalQrOpens: 0,
    totalChecklistViews: 0,
    ips: {},
    sessions: {},
    events: {}
  };
}

function normalizeUsage(value) {
  const source = value && typeof value === "object" ? structuredClone(value) : {};
  return {
    totalVisits: Number(source.totalVisits || 0),
    totalQrOpens: Number(source.totalQrOpens || 0),
    totalChecklistViews: Number(source.totalChecklistViews || 0),
    ips: source.ips && typeof source.ips === "object" && !Array.isArray(source.ips) ? source.ips : {},
    sessions: source.sessions && typeof source.sessions === "object" && !Array.isArray(source.sessions) ? source.sessions : {},
    events: source.events && typeof source.events === "object" && !Array.isArray(source.events) ? source.events : {}
  };
}

function ensureIp(usage, ip, source = {}) {
  const key = String(ip || source.ip || "unknown");
  if (!usage.ips[key]) {
    usage.ips[key] = {
      ip: key,
      visits: 0,
      qrOpens: 0,
      checklistViews: 0,
      firstSeenAt: source.firstSeenAt || new Date().toISOString(),
      lastSeenAt: source.lastSeenAt || new Date().toISOString(),
      lastPath: source.lastPath || ""
    };
  }
  return usage.ips[key];
}

function laterTimestamp(left, right) {
  const leftTime = new Date(left || 0).getTime();
  const rightTime = new Date(right || 0).getTime();
  return rightTime >= leftTime ? (right || left) : left;
}

function trimObjectByDate(value, limit) {
  const entries = Object.entries(value || {});
  if (entries.length <= limit) return value || {};
  return Object.fromEntries(
    entries
      .sort((a, b) => new Date(b[1]?.lastSeenAt || b[1]?.createdAt || 0) - new Date(a[1]?.lastSeenAt || a[1]?.createdAt || 0))
      .slice(0, limit)
  );
}

function mergeUsage(storedValue, baselineValue, desiredValue) {
  const stored = normalizeUsage(storedValue);
  const baseline = normalizeUsage(baselineValue);
  const desired = normalizeUsage(desiredValue);

  for (const [sessionId, session] of Object.entries(desired.sessions)) {
    const baselineSession = baseline.sessions[sessionId];
    const storedSession = stored.sessions[sessionId];
    if (!baselineSession && !storedSession) {
      stored.sessions[sessionId] = session;
      stored.totalVisits += 1;
      ensureIp(stored, session.ip, desired.ips?.[session.ip]).visits += 1;
    } else if (baselineSession && serialized(session) !== serialized(baselineSession)) {
      stored.sessions[sessionId] = {
        ...(storedSession || baselineSession),
        ...session,
        lastSeenAt: laterTimestamp(storedSession?.lastSeenAt, session.lastSeenAt)
      };
    }
  }

  for (const sessionId of Object.keys(baseline.sessions)) {
    if (!desired.sessions[sessionId] && serialized(stored.sessions[sessionId]) === serialized(baseline.sessions[sessionId])) {
      delete stored.sessions[sessionId];
    }
  }

  for (const [eventKey, event] of Object.entries(desired.events)) {
    if (!baseline.events[eventKey] && !stored.events[eventKey]) {
      stored.events[eventKey] = event;
      const ipRecord = ensureIp(stored, event.ip, desired.ips?.[event.ip]);
      if (event.type === "qr_open") {
        stored.totalQrOpens += 1;
        ipRecord.qrOpens += 1;
      } else if (event.type === "checklist_view") {
        stored.totalChecklistViews += 1;
        ipRecord.checklistViews += 1;
      }
    }
  }

  for (const eventKey of Object.keys(baseline.events)) {
    if (!desired.events[eventKey] && serialized(stored.events[eventKey]) === serialized(baseline.events[eventKey])) {
      delete stored.events[eventKey];
    }
  }

  for (const [ip, desiredIp] of Object.entries(desired.ips)) {
    const storedIp = ensureIp(stored, ip, desiredIp);
    storedIp.firstSeenAt = storedIp.firstSeenAt || desiredIp.firstSeenAt;
    storedIp.lastSeenAt = laterTimestamp(storedIp.lastSeenAt, desiredIp.lastSeenAt);
    if (desiredIp.lastPath) storedIp.lastPath = desiredIp.lastPath;
  }

  stored.sessions = trimObjectByDate(stored.sessions, 5000);
  stored.events = trimObjectByDate(stored.events, 10000);
  return stored;
}


export {mergeUsage,emptyUsage};
