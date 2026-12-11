package app.hasanath;

import android.content.Context;
import android.graphics.Canvas;
import android.graphics.Color;
import android.graphics.LinearGradient;
import android.graphics.Matrix;
import android.graphics.Paint;
import android.graphics.RadialGradient;
import android.graphics.Shader;
import android.graphics.Typeface;
import android.os.SystemClock;
import android.util.TypedValue;
import android.view.View;

/**
 * The Bismillah on the opening screen, lit from right to left the way it is
 * read.
 *
 * The whole line is there from the start, faint. A soft light then travels
 * across it from the right, leaving each word bright and glowing behind it;
 * once the line is fully lit the glow breathes gently until the app opens.
 *
 * The lettering is Noto Naskh Arabic, the face the Qur'an pages of the app
 * use for surah names, carried in the app (assets/fonts/bismillah.ttf, cut
 * down to just these letters) so it looks the same on every phone.
 */
class BismillahView extends View {
    static final String TEXT =
        "بِسْمِ ٱللَّهِ "
      + "ٱلرَّحْمَـٰنِ "
      + "ٱلرَّحِيمِ";

    private final float dp;
    private final Paint faint = new Paint(Paint.ANTI_ALIAS_FLAG);
    private final Paint lit = new Paint(Paint.ANTI_ALIAS_FLAG);
    private final Paint halo = new Paint(Paint.ANTI_ALIAS_FLAG);
    private final Paint spark = new Paint(Paint.ANTI_ALIAS_FLAG);
    private final Matrix shift = new Matrix();
    private final float soft;
    private Shader litShader, haloShader;
    private float textWidth;
    private long startAt = Long.MAX_VALUE;
    private long duration = 2200;

    BismillahView(Context c) {
        super(c);
        dp = getResources().getDisplayMetrics().density;
        soft = 44 * dp;
        Typeface face = null;
        try {
            face = Typeface.createFromAsset(c.getAssets(), "fonts/bismillah.ttf");
        } catch (Throwable t) {
            face = null;   // the phone's own Arabic face still reads correctly
        }
        float size = TypedValue.applyDimension(TypedValue.COMPLEX_UNIT_SP, 30,
            getResources().getDisplayMetrics());
        for (Paint p : new Paint[] { faint, lit, halo }) {
            if (face != null) p.setTypeface(face);
            p.setTextSize(size);
            p.setTextAlign(Paint.Align.CENTER);
            p.setColor(Color.WHITE);
        }
        faint.setAlpha(64);
        // Both lit passes are painted through a gradient that is clear to the
        // left of the light and solid to the right of it; sliding the
        // gradient is what reveals the line.
        litShader = new LinearGradient(0, 0, soft, 0,
            Color.argb(0, 255, 255, 255), Color.WHITE, Shader.TileMode.CLAMP);
        haloShader = new LinearGradient(0, 0, soft, 0,
            Color.argb(0, 255, 255, 255), Color.argb(255, 255, 244, 214), Shader.TileMode.CLAMP);
        lit.setShader(litShader);
        halo.setShader(haloShader);
        spark.setShader(new RadialGradient(0, 0, 34 * dp,
            new int[] { Color.argb(190, 255, 250, 230), Color.argb(60, 255, 250, 230), Color.argb(0, 255, 250, 230) },
            new float[] { 0f, 0.45f, 1f }, Shader.TileMode.CLAMP));
    }

    /** Begin the light this long from now, and take this long to cross. */
    void start(long delayMs, long durationMs) {
        startAt = SystemClock.uptimeMillis() + delayMs;
        duration = Math.max(400, durationMs);
        invalidate();
    }

    @Override
    protected void onMeasure(int widthSpec, int heightSpec) {
        Paint.FontMetrics fm = lit.getFontMetrics();
        int h = (int) Math.ceil(fm.descent - fm.ascent + 28 * dp);
        setMeasuredDimension(MeasureSpec.getSize(widthSpec), h);
    }

    @Override
    protected void onDraw(Canvas c) {
        int w = getWidth(), h = getHeight();
        if (w == 0) return;
        if (textWidth == 0) {
            textWidth = lit.measureText(TEXT);
            // A narrow screen: shrink the line to fit with a margin.
            float room = w - 40 * dp;
            if (textWidth > room) {
                float scale = room / textWidth;
                for (Paint p : new Paint[] { faint, lit, halo }) p.setTextSize(p.getTextSize() * scale);
                textWidth = lit.measureText(TEXT);
            }
        }
        Paint.FontMetrics fm = lit.getFontMetrics();
        float cx = w / 2f;
        float baseline = h / 2f - (fm.ascent + fm.descent) / 2f;
        float right = cx + textWidth / 2f, left = cx - textWidth / 2f;

        long now = SystemClock.uptimeMillis();
        float p = now < startAt ? 0f : Math.min(1f, (now - startAt) / (float) duration);
        // Unhurried at both ends, steady in the middle: a reading pace.
        float eased = p * p * (3f - 2f * p);
        // Everything right of `edge` is lit.
        float edge = right + soft - eased * (textWidth + soft + 6 * dp);

        c.drawText(TEXT, cx, baseline, faint);

        if (p > 0f) {
            shift.setTranslate(edge - soft, 0);
            litShader.setLocalMatrix(shift);
            haloShader.setLocalMatrix(shift);

            // The glow: the lit letters drawn a few times just off themselves.
            float breathe = p < 1f ? 1f : 0.72f + 0.28f * (float) Math.sin((now - startAt - duration) / 520.0);
            for (int ring = 1; ring <= 2; ring++) {
                float r = ring * 2.2f * dp;
                halo.setAlpha((int) ((ring == 1 ? 46 : 22) * breathe));
                for (int i = 0; i < 8; i++) {
                    double a = Math.PI / 4 * i;
                    c.drawText(TEXT, cx + (float) Math.cos(a) * r, baseline + (float) Math.sin(a) * r, halo);
                }
            }
            c.drawText(TEXT, cx, baseline, lit);

            // The light itself, at the reading edge, fading in and out.
            if (p < 1f) {
                float strength = (float) Math.sin(Math.PI * p);
                spark.setAlpha((int) (255 * Math.min(1f, strength * 1.6f)));
                c.save();
                c.translate(Math.max(left - 8 * dp, edge - soft * 0.4f), h / 2f);
                c.scale(1f, 0.8f);
                c.drawCircle(0, 0, 34 * dp, spark);
                c.restore();
            }
        }
        // Keep drawing until the light has started, crossed, and while it breathes.
        postInvalidateOnAnimation();
    }
}
