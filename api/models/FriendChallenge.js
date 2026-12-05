const mongoose = require("mongoose");

// A challenge shared between friends.
//
// Each participant carries their own streak, so the same challenge produces a
// leaderboard without every check-in rewriting anyone else's document. History
// is stored as dated keys: the streak is recomputed from it, which is what keeps
// an un-check from leaving a streak inflated.
const participantSchema = new mongoose.Schema({
    user: { type: mongoose.Schema.Types.ObjectId, ref: "User", required: true },
    status: { type: String, enum: ["pending", "accepted", "declined"], default: "pending" },
    currentStreak: { type: Number, default: 0 },
    maxStreak: { type: Number, default: 0 },
    // ISO YYYY-MM-DD check-in days, newest first, capped in the service.
    history: [String],
    // Best-run endpoints, recomputed from history in the service so undo can
    // recalculate a correct new best instead of keeping a stale cached max.
    bestStart: { type: String, default: '' },
    bestEnd: { type: String, default: '' },
    // Reading progress for a Qur'an challenge, per participant and per day.
    // The reader posts one call per verse; the service dedupes by "surah:ayah"
    // and checks the day in when the shared target is reached. Kept on the
    // participant so one member's reading never rewrites another's count.
    progressDate: { type: String, default: '' },
    progressAyahs: [String],
    respondedAt: Date
}, { _id: false });

const friendChallengeSchema = new mongoose.Schema({
    name: { type: String, required: true, trim: true },
    creator: { type: mongoose.Schema.Types.ObjectId, ref: "User", required: true },
    participants: [participantSchema],
    // "manual" is the original tick-the-day habit. "quran" is counted from the
    // reader instead, using the shared dailyTarget below.
    kind: { type: String, enum: ["manual", "quran"], default: "manual" },
    dailyTarget: { type: Number, default: 0 },
    // The shared window, in ISO YYYY-MM-DD. Every participant checks in inside
    // the same dates, so the window lives on the challenge rather than on each
    // participant. Empty for documents created before dates existed.
    startDate: { type: String, default: "" },
    endDate: { type: String, default: "" },
    createdAt: { type: Date, default: Date.now }
});

// "Challenges I am invited to or part of" is the only list query.
friendChallengeSchema.index({ "participants.user": 1 });

module.exports = mongoose.model("FriendChallenge", friendChallengeSchema);
