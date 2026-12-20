// Which video a link in a post points to, and whether the app can play it.
//
// A video post used to keep whatever was pasted: the YouTube id when one was
// found, otherwise the link itself, so an Instagram reel was saved and then
// shown as an empty YouTube frame. Now a link is read here first, on the
// server (the one place that cannot be skipped) and in the browser (to say so
// before posting), and anything not playable is refused.
//
// Playable:
//   YouTube    youtu.be/ID, youtube.com/watch?v=ID, /embed/ID, /live/ID,
//              /shorts/ID (kind "short", shown tall), m.youtube.com too
//   Instagram  instagram.com/reel/CODE, /reels/CODE, /p/CODE, /tv/CODE
//              (kind "reel", shown tall)
//   Facebook   facebook.com/reel/ID (tall), /watch?v=ID, /<page>/videos/ID,
//              /share/r/CODE and /share/v/CODE (the links Facebook's own
//              share button gives), fb.watch/CODE
//
// frontend/src/services/videoLinks.js is a copy for the browser, so the page
// can say a link will not play before posting. Keep the two the same
// (scripts/check-video-links.js fails the build when they differ).

const YT_ID = /^[A-Za-z0-9_-]{11}$/;

function toUrl(raw) {
    let value = String(raw || "").trim();
    if (!value) return null;
    if (!/^https?:\/\//i.test(value)) value = `https://${value}`;
    try {
        const url = new URL(value);
        if (url.protocol !== "https:" && url.protocol !== "http:") return null;
        return url;
    } catch (err) {
        return null;
    }
}

function host(url) {
    return url.hostname.toLowerCase().replace(/^(www\.|m\.|mobile\.|web\.)/, "");
}

function youtube(url) {
    const h = host(url);
    const parts = url.pathname.split("/").filter(Boolean);
    let id = "";
    let kind = "video";
    if (h === "youtu.be") id = parts[0] || "";
    else if (h === "youtube.com" || h === "music.youtube.com" || h === "youtube-nocookie.com") {
        if (parts[0] === "watch") id = url.searchParams.get("v") || "";
        else if (["embed", "live", "v"].includes(parts[0])) id = parts[1] || "";
        else if (parts[0] === "shorts") { id = parts[1] || ""; kind = "short"; }
    } else return null;
    if (!YT_ID.test(id)) return null;
    return { provider: "youtube", id, kind, url: kind === "short" ? `https://www.youtube.com/shorts/${id}` : `https://youtu.be/${id}` };
}

function instagram(url) {
    if (host(url) !== "instagram.com") return null;
    const parts = url.pathname.split("/").filter(Boolean);
    // instagram.com/<user>/reel/CODE is also given by the app.
    const at = parts.findIndex((p) => ["reel", "reels", "p", "tv"].includes(p));
    if (at < 0) return null;
    const code = parts[at + 1] || "";
    if (!/^[A-Za-z0-9_-]{5,40}$/.test(code)) return null;
    const kind = parts[at] === "p" ? "post" : "reel";
    const path = kind === "post" ? "p" : "reel";
    return { provider: "instagram", id: code, kind, url: `https://www.instagram.com/${path}/${code}/` };
}

function facebook(url) {
    const h = host(url);
    const parts = url.pathname.split("/").filter(Boolean);
    if (h === "fb.watch") {
        const code = parts[0] || "";
        if (!/^[A-Za-z0-9_-]{4,40}$/.test(code)) return null;
        return { provider: "facebook", id: code, kind: "video", url: `https://fb.watch/${code}/` };
    }
    if (h !== "facebook.com" && h !== "fb.com") return null;
    if (parts[0] === "reel" && /^\d{5,25}$/.test(parts[1] || "")) {
        return { provider: "facebook", id: parts[1], kind: "reel", url: `https://www.facebook.com/reel/${parts[1]}` };
    }
    if (parts[0] === "watch") {
        const v = url.searchParams.get("v") || "";
        if (/^\d{5,25}$/.test(v)) return { provider: "facebook", id: v, kind: "video", url: `https://www.facebook.com/watch/?v=${v}` };
        return null;
    }
    if (parts[0] === "share" && ["r", "v"].includes(parts[1]) && /^[A-Za-z0-9_-]{4,40}$/.test(parts[2] || "")) {
        return { provider: "facebook", id: parts[2], kind: parts[1] === "r" ? "reel" : "video", url: `https://www.facebook.com/share/${parts[1]}/${parts[2]}/` };
    }
    const at = parts.indexOf("videos");
    if (at >= 0) {
        const id = parts.slice(at + 1).find((p) => /^\d{5,25}$/.test(p));
        if (id) return { provider: "facebook", id, kind: "video", url: `https://www.facebook.com/watch/?v=${id}` };
    }
    return null;
}

// { provider, id, kind, url } for a playable link, or null.
function parseVideoLink(raw) {
    const value = String(raw || "").trim();
    // A bare YouTube id, as old posts stored it.
    if (YT_ID.test(value)) return { provider: "youtube", id: value, kind: "video", url: `https://youtu.be/${value}` };
    const url = toUrl(value);
    if (!url) return null;
    return youtube(url) || instagram(url) || facebook(url);
}

// The address to put in the player frame.
function embedUrl(video) {
    if (!video || !video.provider) return "";
    if (video.provider === "youtube") return `https://www.youtube.com/embed/${video.id}`;
    if (video.provider === "instagram") return `https://www.instagram.com/${video.kind === "post" ? "p" : "reel"}/${video.id}/embed/`;
    if (video.provider === "facebook") {
        return `https://www.facebook.com/plugins/video.php?href=${encodeURIComponent(video.url)}&show_text=false`;
    }
    return "";
}

// Tall players for Shorts and reels, wide for the rest.
function isTall(video) {
    return Boolean(video && (video.kind === "short" || video.kind === "reel" || (video.provider === "instagram")));
}

module.exports = { parseVideoLink, embedUrl, isTall };
