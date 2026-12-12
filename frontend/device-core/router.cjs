// Just enough of Express for api/routes/privateData.js: routes with :params,
// a chain of handlers, and a response that is a status and a JSON body.

function createRouter() {
    const routes = [];
    const add = (method) => (path, ...handlers) => {
        routes.push({ method, parts: path.split("/"), handlers });
    };
    const app = {
        get: add("GET"),
        post: add("POST"),
        put: add("PUT"),
        patch: add("PATCH"),
        delete: add("DELETE")
    };

    // First match wins, as in Express, so the order routes were registered in
    // still decides between /challenges/streaks and /challenges/:id.
    function match(method, pathname) {
        const parts = String(pathname || "").split("/");
        for (const route of routes) {
            if (route.method !== method || route.parts.length !== parts.length) continue;
            const params = {};
            let ok = true;
            for (let i = 0; i < parts.length; i += 1) {
                const want = route.parts[i];
                if (want.startsWith(":")) {
                    if (!parts[i]) { ok = false; break; }
                    try { params[want.slice(1)] = decodeURIComponent(parts[i]); }
                    catch (err) { ok = false; break; }
                } else if (want !== parts[i]) { ok = false; break; }
            }
            if (ok) return { route, params };
        }
        return null;
    }

    function handle(request, context) {
        const method = String(request.method || "GET").toUpperCase();
        const [pathname, search = ""] = String(request.path || "").split("?");
        const found = match(method, pathname);
        if (!found) return Promise.resolve({ status: 404, body: { error: "not-found" }, matched: false });

        const query = {};
        new URLSearchParams(search).forEach((value, key) => { query[key] = value; });

        return new Promise((resolve) => {
            let done = false;
            const finish = (status, body) => {
                if (done) return;
                done = true;
                // What crosses the network is JSON, so what a page receives
                // here is JSON too: dates as strings, ids as strings.
                const clean = body === undefined ? null : JSON.parse(JSON.stringify(body));
                resolve({ status, body: clean, matched: true });
            };
            const req = {
                method,
                path: pathname,
                params: found.params,
                query,
                body: request.body && typeof request.body === "object" ? request.body : {},
                headers: {},
                user: context.user,
                today: context.today,
                isAuthenticated: () => true,
                get: () => undefined
            };
            const res = {
                statusCode: 200,
                status(code) { this.statusCode = code; return this; },
                set() { return this; },
                json(body) { finish(this.statusCode, body); return this; },
                send(body) { finish(this.statusCode, body); return this; }
            };
            let index = 0;
            const next = (err) => {
                if (err) return finish(500, { error: "failed" });
                const handler = found.route.handlers[index];
                index += 1;
                if (!handler) return finish(404, { error: "not-found" });
                try {
                    const out = handler(req, res, next);
                    if (out && typeof out.then === "function") {
                        out.then(null, () => finish(500, { error: "failed" }));
                    }
                } catch (thrown) {
                    finish(500, { error: "failed" });
                }
            };
            next();
        });
    }

    return { app, match, handle };
}

module.exports = { createRouter };
