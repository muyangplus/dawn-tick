package com.dawntick.app.widget

import android.content.Context
import android.content.res.Configuration
import android.graphics.Color
import android.view.View
import android.widget.RemoteViews
import com.dawntick.app.R

internal enum class WidgetStyle { SOFT, GLASS, BLOCK }

/**
 * 一次绘制用到的样式与配色。颜色由 Web 层按主题算好写进快照，这里只取用；
 * 旧快照缺的颜色由已有的几种推出，没有快照时用内置的一套。
 */
internal data class WidgetPalette(
    val style: WidgetStyle,
    val ink: Int,
    val muted: Int,
    val accent: Int,
    val danger: Int,
    /** 可带透明度。 */
    val surface: Int,
    val line: Int,
    val outline: Int,
    val selected: Int,
    val onSelected: Int,
    val surfaceFrom: Int,
    val surfaceTo: Int,
    val heroFrom: Int,
    val heroTo: Int,
    val onHero: Int,
    val row: Int,
    val dangerRow: Int,
    val onDangerRow: Int,
) {
    companion object {
        fun of(context: Context, snapshot: WidgetSnapshot?): WidgetPalette {
            val colors = snapshot?.colors
            val dark = when (snapshot?.background) {
                "dark" -> true
                "transparent" -> isNightMode(context)
                else -> false
            }
            val ink = parse(colors?.ink) ?: if (dark) 0xFFF3EFF6.toInt() else 0xFF1F1B24.toInt()
            val muted = parse(colors?.muted) ?: if (dark) 0xFFA79FB3.toInt() else 0xFF6B6475.toInt()
            val danger = parse(colors?.danger) ?: if (dark) 0xFFFF8A8A.toInt() else 0xFFB3261E.toInt()
            // 更早的快照没有 accent，用 danger 作强调色
            val accent = parse(colors?.accent) ?: danger
            val surface = parse(colors?.surface) ?: if (dark) 0xFF1E1A26.toInt() else Color.WHITE
            val selected = parse(colors?.selected) ?: blend(surface, accent, 0.12f)
            val dangerRow = parse(colors?.dangerRow) ?: selected
            return WidgetPalette(
                style = when (snapshot?.style) {
                    "glass" -> WidgetStyle.GLASS
                    "block" -> WidgetStyle.BLOCK
                    else -> WidgetStyle.SOFT
                },
                ink = ink,
                muted = muted,
                accent = accent,
                danger = danger,
                surface = surface,
                line = parse(colors?.line) ?: blend(surface, muted, 0.2f),
                outline = parse(colors?.outline) ?: muted,
                selected = selected,
                onSelected = parse(colors?.onSelected) ?: accent,
                surfaceFrom = parse(colors?.surfaceFrom) ?: surface,
                surfaceTo = parse(colors?.surfaceTo) ?: surface,
                heroFrom = parse(colors?.heroFrom) ?: selected,
                heroTo = parse(colors?.heroTo) ?: selected,
                onHero = parse(colors?.onHero) ?: ink,
                row = parse(colors?.row) ?: selected,
                dangerRow = dangerRow,
                onDangerRow = parse(colors?.onDangerRow) ?: danger,
            )
        }

        private fun isNightMode(context: Context): Boolean =
            (context.resources.configuration.uiMode and Configuration.UI_MODE_NIGHT_MASK) ==
                Configuration.UI_MODE_NIGHT_YES

        /** `#RRGGBB` / `#AARRGGBB`；空串或非法值为 null。 */
        fun parse(value: String?): Int? {
            if (value.isNullOrEmpty()) return null
            return try {
                Color.parseColor(value)
            } catch (_: IllegalArgumentException) {
                null
            }
        }

        /** 不带透明度的混色，[amount] 为 [to] 的占比。 */
        private fun blend(from: Int, to: Int, amount: Float): Int {
            fun channel(a: Int, b: Int): Int = (a + (b - a) * amount).toInt()
            return Color.rgb(
                channel(Color.red(from), Color.red(to)),
                channel(Color.green(from), Color.green(to)),
                channel(Color.blue(from), Color.blue(to)),
            )
        }
    }
}

/** 给布局里的白色形状着色。 */
internal object WidgetPaint {
    /**
     * 显示图片层并着色。着色只取 RGB，透明度另设：`setColorFilter` 遇到半透明色会与白色混合。
     */
    fun fill(views: RemoteViews, id: Int, color: Int) {
        views.setViewVisibility(id, View.VISIBLE)
        views.setInt(id, "setColorFilter", color or 0xFF000000.toInt())
        views.setInt(id, "setImageAlpha", Color.alpha(color))
    }

    /** 普通卡面；渐变玻璃另加两处高光与描边。 */
    fun surface(views: RemoteViews, palette: WidgetPalette) {
        fill(views, R.id.widget_surface, palette.surface)
        if (palette.style != WidgetStyle.GLASS) return
        val alpha = palette.surface and 0xFF000000.toInt()
        fill(views, R.id.widget_surface_from, (palette.surfaceFrom and 0xFFFFFF) or alpha)
        fill(views, R.id.widget_surface_to, (palette.surfaceTo and 0xFFFFFF) or alpha)
        fill(views, R.id.widget_surface_edge, EDGE)
    }

    /** 整张强调卡片：渐变玻璃用主题渐变，课程色块用课程色。 */
    fun hero(views: RemoteViews, palette: WidgetPalette, from: Int, to: Int) {
        fill(views, R.id.widget_surface, from)
        if (from != to) fill(views, R.id.widget_surface_hero, to)
        if (palette.style == WidgetStyle.GLASS) fill(views, R.id.widget_surface_edge, EDGE)
    }

    private const val EDGE = 0x59FFFFFF
}
