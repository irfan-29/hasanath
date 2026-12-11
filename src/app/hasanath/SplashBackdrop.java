package app.hasanath;

import android.content.Context;
import android.graphics.Canvas;
import android.graphics.Color;
import android.graphics.LinearGradient;
import android.graphics.Paint;
import android.graphics.Path;
import android.graphics.RadialGradient;
import android.graphics.Shader;
import android.os.SystemClock;
import android.view.View;

/**
 * The moving background of the opening screen, drawn behind the logo and the
 * name: a soft top-to-bottom shade over the accent colour, a faint pattern of
 * eight-pointed stars drifting slowly, a glow that breathes behind the logo
 * with rings rippling out from it, and (only when loading takes a while) a
 * thin line at the bottom that shows the app is still working.
 *
 * Everything is drawn in white or black at low opacity, so it suits every
 * accent colour without knowing which one is in use.
 */
class SplashBackdrop extends View {
    private final float dp;
    private final long start = SystemClock.uptimeMillis();
    private final Paint shade = new Paint(Paint.ANTI_ALIAS_FLAG);
    private final Paint glow = new Paint(Paint.ANTI_ALIAS_FLAG);
    private final Paint line = new Paint(Paint.ANTI_ALIAS_FLAG);
    private final Paint fill = new Paint(Paint.ANTI_ALIAS_FLAG);
    private final Path star = new Path();
    private float focusOffsetY;      // where the logo settles, relative to the centre
    private long progressAt = Long.MAX_VALUE;
    private int shadedFor = -1;

    SplashBackdrop(Context c) {
        super(c);
        dp = getResources().getDisplayMetrics().density;
        line.setStyle(Paint.Style.STROKE);
        line.setColor(Color.WHITE);
        buildStar(15 * dp);
    }

    /** The logo's resting place, so the glow and rings sit behind it. */
    void setFocusOffset(float y) { focusOffsetY = y; }

    /** Show the loading line this long after the screen appeared. */
    void showProgressAfter(long ms) { progressAt = start + ms; }

    // Two squares, one turned 45 degrees: the eight-pointed star of Islamic
    // geometric art, as an outline.
    private void buildStar(float r) {
        star.reset();
        for (int k = 0; k < 2; k++) {
            for (int i = 0; i < 4; i++) {
                double a = Math.PI / 4 * k + Math.PI / 2 * i;
                float x = (float) (Math.cos(a) * r), y = (float) (Math.sin(a) * r);
                if (i == 0) star.moveTo(x, y); else star.lineTo(x, y);
            }
            star.close();
        }
    }

    private static float ease(float t) {
        t = Math.max(0f, Math.min(1f, t));
        return 1f - (1f - t) * (1f - t);
    }

    @Override
    protected void onDraw(Canvas c) {
        int w = getWidth(), h = getHeight();
        if (w == 0 || h == 0) return;
        long now = SystemClock.uptimeMillis();
        float t = (now - start) / 1000f;
        float cx = w / 2f, cy = h / 2f + focusOffsetY * ease(t / 0.45f);

        // Lighter at the top, deeper at the bottom.
        if (shadedFor != h) {
            shade.setShader(new LinearGradient(0, 0, 0, h,
                new int[] { Color.argb(46, 255, 255, 255), Color.argb(0, 255, 255, 255), Color.argb(84, 0, 0, 0) },
                new float[] { 0f, 0.42f, 1f }, Shader.TileMode.CLAMP));
            glow.setShader(new RadialGradient(0, 0, 210 * dp,
                // Kept faint: the logo is white, and a bright glow behind it washes it out.
                new int[] { Color.argb(34, 255, 255, 255), Color.argb(13, 255, 255, 255), Color.argb(0, 255, 255, 255) },
                new float[] { 0f, 0.5f, 1f }, Shader.TileMode.CLAMP));
            shadedFor = h;
        }
        c.drawRect(0, 0, w, h, shade);

        // The star pattern: fades in, drifts, and thins out near the logo.
        float cell = 64 * dp;
        float drift = (t * 5 * dp) % cell;
        float patternIn = ease((t - 0.1f) / 0.9f);
        line.setStrokeWidth(1.1f * dp);
        int row = 0;
        for (float y = -cell + drift; y < h + cell; y += cell, row++) {
            float shift = (row % 2 == 0) ? 0 : cell / 2f;
            for (float x = -cell + shift; x < w + cell; x += cell) {
                float d = (float) Math.hypot(x - cx, y - cy) / (220 * dp);
                float away = Math.min(1f, d * d);
                int a = (int) (30 * patternIn * (0.25f + 0.75f * away));
                if (a <= 0) continue;
                line.setAlpha(a);
                c.save();
                c.translate(x, y);
                c.drawPath(star, line);
                c.restore();
            }
        }

        // The glow behind the logo, breathing.
        float breath = 1f + 0.06f * (float) Math.sin(t * 2.1f);
        c.save();
        c.translate(cx, cy);
        c.scale(breath, breath);
        glow.setAlpha((int) (255 * ease(t / 0.6f)));
        c.drawCircle(0, 0, 210 * dp, glow);
        c.restore();

        // Rings rippling out from the logo.
        float period = 2.6f;
        for (int i = 0; i < 3; i++) {
            float p = ((t - 0.25f) / period + i / 3f) % 1f;
            if (t < 0.25f || p < 0) continue;
            float r = (62 + 150 * ease(p)) * dp;
            line.setStrokeWidth(1.4f * dp);
            line.setAlpha((int) (70 * (1f - p) * (1f - p)));
            c.drawCircle(cx, cy, r, line);
        }

        // Still loading: a short bar sliding along a faint track.
        if (now >= progressAt) {
            float in = ease((now - progressAt) / 300f);
            float trackW = 132 * dp, trackH = 3 * dp;
            // Under the Bismillah, clear of the gesture bar.
            float left = cx - trackW / 2f, top = h - 36 * dp;
            fill.setColor(Color.argb((int) (56 * in), 255, 255, 255));
            c.drawRoundRect(left, top, left + trackW, top + trackH, trackH, trackH, fill);
            float q = ((now - progressAt) % 1300) / 1300f;
            float barW = trackW * 0.38f;
            float bx = left - barW + (trackW + barW) * q;
            c.save();
            c.clipRect(left, top, left + trackW, top + trackH);
            fill.setColor(Color.argb((int) (235 * in), 255, 255, 255));
            c.drawRoundRect(bx, top, bx + barW, top + trackH, trackH, trackH, fill);
            c.restore();
        }

        postInvalidateOnAnimation();
    }
}
