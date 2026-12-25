package com.dawntick.app.widget

import android.appwidget.AppWidgetManager
import android.content.Context
import android.os.Bundle
import android.widget.RemoteViews

/** 小组件在桌面上的尺寸，单位 dp。 */
internal data class WidgetSize(val width: Int, val height: Int) {
    /** 去掉内边距后的宽高。 */
    val innerWidth: Int get() = width - PADDING_DP * 2
    val innerHeight: Int get() = height - PADDING_DP * 2

    /** 标题行下方能用的高度。 */
    val bodyHeight: Int get() = innerHeight - HEADER_DP

    companion object {
        /** 与 @dimen/widget_root_padding 一致。 */
        const val PADDING_DP = 14
        /** 与 @dimen/widget_header_height、@dimen/widget_header_gap 之和一致。 */
        const val HEADER_DP = 24

        /**
         * 竖屏与横屏各画一份：竖屏的尺寸是最小宽 × 最大高，横屏是最大宽 × 最小高。
         * 启动器没给出尺寸时用 [fallback]，即 appwidget-provider 里的最小尺寸。
         */
        fun render(
            context: Context,
            appWidgetId: Int,
            fallback: WidgetSize,
            build: (WidgetSize) -> RemoteViews,
        ): RemoteViews {
            val options: Bundle? =
                if (appWidgetId == AppWidgetManager.INVALID_APPWIDGET_ID) null
                else AppWidgetManager.getInstance(context).getAppWidgetOptions(appWidgetId)
            val portrait = sizeOf(
                options,
                AppWidgetManager.OPTION_APPWIDGET_MIN_WIDTH,
                AppWidgetManager.OPTION_APPWIDGET_MAX_HEIGHT,
                fallback,
            )
            val landscape = sizeOf(
                options,
                AppWidgetManager.OPTION_APPWIDGET_MAX_WIDTH,
                AppWidgetManager.OPTION_APPWIDGET_MIN_HEIGHT,
                fallback,
            )
            return if (portrait == landscape) build(portrait) else RemoteViews(build(landscape), build(portrait))
        }

        private fun sizeOf(options: Bundle?, widthKey: String, heightKey: String, fallback: WidgetSize): WidgetSize {
            val width = options?.getInt(widthKey) ?: 0
            val height = options?.getInt(heightKey) ?: 0
            return WidgetSize(
                if (width > 0) width else fallback.width,
                if (height > 0) height else fallback.height,
            )
        }
    }
}
