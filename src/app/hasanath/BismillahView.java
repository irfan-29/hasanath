package app.hasanath;

import android.content.Context;
import android.graphics.Canvas;
import android.graphics.Color;
import android.graphics.LinearGradient;
import android.graphics.Matrix;
import android.graphics.Paint;
import android.graphics.Path;
import android.graphics.RadialGradient;
import android.graphics.RectF;
import android.graphics.Shader;
import android.graphics.Typeface;
import android.os.SystemClock;
import android.util.TypedValue;
import android.view.View;

/**
 * The Bismillah on the opening screen, as calligraphy, lit from right to left
 * the way it is read.
 *
 * The whole piece is there from the start, faint. A soft light then travels
 * across it from the right, along the long sweep of "Bism" and through each
 * word, leaving it bright and glowing behind; once it is fully lit the glow
 * breathes gently until the app opens.
 *
 * The calligraphy comes from the Bismillah sign (U+FDFD) of the Amiri
 * typeface (SIL Open Font License), with the long sweep after "Bis" shortened
 * to a fifth of its length so the piece is compact
 * (scripts/build-bismillah-font.py makes assets/fonts/bismillah.ttf, a font
 * holding just that one sign). It is drawn as a shape, a little over a third
 * of the screen wide, centred. If the font cannot be read, the line is written out in the
 * phone's own Arabic lettering instead.
 */
class BismillahView extends View {
    /** The line written out, for phones where the calligraphy is unavailable. */
    static final String TEXT =
        "بِسْمِ ٱللَّهِ "
      + "ٱلرَّحْمَـٰنِ "
      + "ٱلرَّحِيمِ";
    static final String SIGN = "﷽";

    private final float dp;
    private final Paint faint = new Paint(Paint.ANTI_ALIAS_FLAG);
    private final Paint lit = new Paint(Paint.ANTI_ALIAS_FLAG);
    private final Paint halo = new Paint(Paint.ANTI_ALIAS_FLAG);
    private final Paint spark = new Paint(Paint.ANTI_ALIAS_FLAG);
    private final Matrix shift = new Matrix();
    private final float soft;
    private final Shader litShader, haloShader;

    /** The calligraphy as drawn in the font, before it is fitted to the screen. */
    private Path source;
    private final RectF sourceBounds = new RectF();
    /** The calligraphy fitted to this view; null when writing the line out. */
    private Path shape;
    private final RectF bounds = new RectF();
    private int fittedFor = -1;
    private float textWidth;

    private long startAt = Long.MAX_VALUE;
    private long duration = 2300;

    BismillahView(Context c) {
        super(c);
        dp = getResources().getDisplayMetrics().density;
        soft = 22 * dp;
        float size = TypedValue.applyDimension(TypedValue.COMPLEX_UNIT_SP, 24,
            getResources().getDisplayMetrics());
        for (Paint p : new Paint[] { faint, lit, halo }) {
            p.setTextSize(size);
            p.setTextAlign(Paint.Align.CENTER);
            p.setColor(Color.WHITE);
            p.setStyle(Paint.Style.FILL);
        }
        faint.setAlpha(60);
        try {
            Typeface face = Typeface.createFromAsset(c.getAssets(), "fonts/bismillah.ttf");
            Paint probe = new Paint(Paint.ANTI_ALIAS_FLAG);
            probe.setTypeface(face);
            probe.setTextSize(200);
            Path p = new Path();
            probe.getTextPath(SIGN, 0, SIGN.length(), 0, 0, p);
            p.computeBounds(sourceBounds, true);
            // A real piece of calligraphy is far wider than it is tall. Anything
            // else means the sign was not found and a stand-in box came back.
            if (sourceBounds.width() > sourceBounds.height() * 3f && sourceBounds.height() > 1f) source = p;
        } catch (Throwable t) {
            source = null;
        }
        // Both lit passes are painted through a gradient that is clear to the
        // left of the light and solid to the right of it; sliding the
        // gradient is what reveals the piece.
        litShader = new LinearGradient(0, 0, soft, 0,
            Color.argb(0, 255, 255, 255), Color.WHITE, Shader.TileMode.CLAMP);
        haloShader = new LinearGradient(0, 0, soft, 0,
            Color.argb(0, 255, 255, 255), Color.argb(255, 255, 244, 214), Shader.TileMode.CLAMP);
        lit.setShader(litShader);
        halo.setShader(haloShader);
        spark.setShader(new RadialGradient(0, 0, 18 * dp,
            new int[] { Color.argb(110, 255, 250, 230), Color.argb(34, 255, 250, 230), Color.argb(0, 255, 250, 230) },
            new float[] { 0f, 0.45f, 1f }, Shader.TileMode.CLAMP));
    }

    /** Begin the light this long from now, and take this long to cross. */
    void start(long delayMs, long durationMs) {
        startAt = SystemClock.uptimeMillis() + delayMs;
        duration = Math.max(400, durationMs);
        invalidate();
    }

    /** How wide the piece is drawn on a screen this wide. */
    private float targetWidth(int viewWidth) {
        // A quiet line at the foot of the screen, clearly smaller than the
        // app's name above it: a little over a third of the screen, centred.
        return Math.min(viewWidth * 0.38f, 180 * dp);
    }

    @Override
    protected void onMeasure(int widthSpec, int heightSpec) {
        int w = MeasureSpec.getSize(widthSpec);
        float h;
        if (source != null) {
            h = sourceBounds.height() * targetWidth(w) / sourceBounds.width() + 36 * dp;
        } else {
            Paint.FontMetrics fm = lit.getFontMetrics();
            h = fm.descent - fm.ascent + 32 * dp;
        }
        setMeasuredDimension(w, (int) Math.ceil(h));
    }

    /** Scale the calligraphy to the view and centre it. */
    private void fit(int w, int h) {
        fittedFor = w;
        if (source == null) { shape = null; return; }
        float scale = targetWidth(w) / sourceBounds.width();
        Matrix m = new Matrix();
        m.setTranslate(-sourceBounds.centerX(), -sourceBounds.centerY());
        m.postScale(scale, scale);
        m.postTranslate(w / 2f, h / 2f);
        shape = new Path();
        source.transform(m, shape);
        shape.computeBounds(bounds, true);
    }

    private void paintPiece(Canvas c, float dx, float dy, Paint p, float cx, float baseline) {
        if (shape != null) {
            c.save();
            c.translate(dx, dy);
            c.drawPath(shape, p);
            c.restore();
        } else {
            c.drawText(TEXT, cx + dx, baseline + dy, p);
        }
    }

    @Override
    protected void onDraw(Canvas c) {
        int w = getWidth(), h = getHeight();
        if (w == 0) return;
        if (fittedFor != w) fit(w, h);

        float cx = w / 2f, baseline = 0f, left, right;
        if (shape != null) {
            left = bounds.left;
            right = bounds.right;
        } else {
            if (textWidth == 0) {
                textWidth = lit.measureText(TEXT);
                float room = w - 40 * dp;
                if (textWidth > room) {
                    float scale = room / textWidth;
                    for (Paint p : new Paint[] { faint, lit, halo }) p.setTextSize(p.getTextSize() * scale);
                    textWidth = lit.measureText(TEXT);
                }
            }
            Paint.FontMetrics fm = lit.getFontMetrics();
            baseline = h / 2f - (fm.ascent + fm.descent) / 2f;
            left = cx - textWidth / 2f;
            right = cx + textWidth / 2f;
        }

        long now = SystemClock.uptimeMillis();
        float p = now < startAt ? 0f : Math.min(1f, (now - startAt) / (float) duration);
        // Unhurried at both ends, steady in the middle: a reading pace.
        float eased = p * p * (3f - 2f * p);
        // Everything right of `edge` is lit.
        float edge = right + soft - eased * (right - left + soft + 6 * dp);

        paintPiece(c, 0, 0, faint, cx, baseline);

        if (p > 0f) {
            shift.setTranslate(edge - soft, 0);
            litShader.setLocalMatrix(shift);
            haloShader.setLocalMatrix(shift);

            // The glow: the lit strokes drawn a few times just off themselves.
            float breathe = p < 1f ? 1f : 0.8f + 0.2f * (float) Math.sin((now - startAt - duration) / 520.0);
            for (int ring = 1; ring <= 2; ring++) {
                float r = ring * 0.8f * dp;
                // Faint on purpose: a strong glow fills in the fine strokes and
                // makes the calligraphy hard to read.
                halo.setAlpha((int) ((ring == 1 ? 20 : 8) * breathe));
                for (int i = 0; i < 8; i++) {
                    double a = Math.PI / 4 * i;
                    paintPiece(c, (float) Math.cos(a) * r, (float) Math.sin(a) * r, halo, cx, baseline);
                }
            }
            paintPiece(c, 0, 0, lit, cx, baseline);

            // The light itself, at the reading edge, fading in and out.
            if (p < 1f) {
                float strength = (float) Math.sin(Math.PI * p);
                spark.setAlpha((int) (255 * Math.min(1f, strength * 1.6f)));
                c.save();
                c.translate(Math.max(left - 8 * dp, edge - soft * 0.4f), h / 2f);
                c.scale(1f, 0.8f);
                c.drawCircle(0, 0, 18 * dp, spark);
                c.restore();
            }
        }
        // Keep drawing until the light has started, crossed, and while it breathes.
        postInvalidateOnAnimation();
    }
}
