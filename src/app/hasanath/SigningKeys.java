package app.hasanath;

import android.content.Context;
import android.content.pm.PackageInfo;
import android.content.pm.PackageManager;
import android.content.pm.Signature;
import android.content.pm.SigningInfo;
import android.os.Build;

import org.json.JSONArray;
import org.json.JSONObject;

import java.security.MessageDigest;
import java.security.NoSuchAlgorithmException;

/**
 * Which key this copy of the app is signed with.
 *
 * Android opens hasanath.app links in the app only when the site lists the
 * app's signing key (/.well-known/assetlinks.json). Google Play holds that key
 * and can come to sign with a new one. When the site does not list it, links
 * go to the browser and "Supported web addresses" is left switched off, and
 * nothing tells the owner. So each copy of the app says which key it carries,
 * the web app passes that to the server (frontend/src/services/signingKey.js),
 * and the admin page warns when a key in use is missing from the site's list.
 *
 * Only the key and the app's version are given. Nothing here describes the
 * phone or the person using it.
 */
final class SigningKeys {

    private SigningKeys() { }

    /**
     * {"keys":["87:2A:..."],"versionCode":15,"versionName":"1.2.3"}, or "" if
     * the phone does not say. `keys` is the key the app is signed with now:
     * one, or several in the rare case of an app signed by more than one. Keys
     * it was signed with before are left out, because the one in use is the
     * one the site has to list.
     */
    static String describe(Context c) {
        try {
            PackageManager pm = c.getPackageManager();
            PackageInfo info;
            Signature[] signers;
            if (Build.VERSION.SDK_INT >= 28) {
                info = pm.getPackageInfo(c.getPackageName(), PackageManager.GET_SIGNING_CERTIFICATES);
                signers = Since28.signers(info);
            } else {
                info = pm.getPackageInfo(c.getPackageName(), PackageManager.GET_SIGNATURES);
                signers = info.signatures;
            }
            if (signers == null) return "";
            JSONArray keys = new JSONArray();
            for (Signature signer : signers) {
                if (signer != null) keys.put(fingerprint(signer.toByteArray()));
            }
            if (keys.length() == 0) return "";
            JSONObject out = new JSONObject();
            out.put("keys", keys);
            out.put("versionCode", info.versionCode);
            out.put("versionName", info.versionName == null ? "" : info.versionName);
            return out.toString();
        } catch (Throwable t) {
            // The page treats "" as "this copy cannot say", and sends nothing.
            return "";
        }
    }

    /**
     * A certificate's SHA-256, written the way Play Console and
     * assetlinks.json write it: "87:2A:6E:...", 32 pairs.
     */
    static String fingerprint(byte[] certificate) throws NoSuchAlgorithmException {
        byte[] digest = MessageDigest.getInstance("SHA-256").digest(certificate);
        StringBuilder out = new StringBuilder(digest.length * 3);
        for (int i = 0; i < digest.length; i++) {
            if (i > 0) out.append(':');
            out.append(Character.toUpperCase(Character.forDigit((digest[i] >> 4) & 0xF, 16)));
            out.append(Character.toUpperCase(Character.forDigit(digest[i] & 0xF, 16)));
        }
        return out.toString();
    }

    /** Kept apart, so a phone older than Android 9 never meets a class it does not have. */
    private static final class Since28 {
        static Signature[] signers(PackageInfo info) {
            SigningInfo signing = info.signingInfo;
            return signing == null ? null : signing.getApkContentsSigners();
        }
    }
}
