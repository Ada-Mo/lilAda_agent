#include "camera_bridge.h"

#include <stddef.h>

#include "img_jpeg.h"
#include "lisa_log.h"
#include "service_camera.h"
#include "sysheap.h"

#define TAG "camera_bridge"

static uint8_t *s_jpeg;

int camera_bridge_init(void)
{
    int ret = service_camera_init();

    if (ret != 0) {
        LISA_LOGE(TAG, "camera init failed: %d", ret);
        return ret;
    }

    LISA_LOGI(TAG, "camera init success");
    return 0;
}

int camera_bridge_capture_jpeg(uint8_t **jpeg, uint32_t *len,
                               uint16_t *width, uint16_t *height)
{
    uint8_t *rgb565 = NULL;
    uint32_t rgb565_len;
    int ret;

    if (!jpeg || !len || !width || !height) {
        LISA_LOGE(TAG, "camera capture failed: invalid output parameters");
        return -1;
    }

    *jpeg = NULL;
    *len = 0;
    *width = 0;
    *height = 0;

    if (!service_camera_is_inited()) {
        LISA_LOGE(TAG, "camera capture failed: camera not initialized");
        return -2;
    }

    ret = service_camera_get_framesize(width, height);
    if (ret != 0) {
        LISA_LOGE(TAG, "camera capture failed: get framesize error %d", ret);
        return ret;
    }

    rgb565_len = (uint32_t)(*width) * (uint32_t)(*height) * 2U;
    rgb565 = psram_malloc(rgb565_len);
    if (!rgb565) {
        LISA_LOGE(TAG, "camera capture failed: RGB565 allocation error, size=%u",
                  rgb565_len);
        return -3;
    }

    ret = service_camera_capture(rgb565, rgb565_len);
    if (ret != 0) {
        LISA_LOGE(TAG, "camera capture failed: service capture error %d", ret);
        psram_free(rgb565);
        return ret;
    }

    camera_bridge_release();
    ret = image_rgb565_to_jpeg(rgb565, rgb565_len, *width, *height,
                               &s_jpeg, len);
    psram_free(rgb565);
    if (ret != 0) {
        LISA_LOGE(TAG, "camera capture failed: JPEG encode error %d", ret);
        s_jpeg = NULL;
        *len = 0;
        return ret;
    }

    *jpeg = s_jpeg;
    LISA_LOGI(TAG, "camera capture success");
    LISA_LOGI(TAG, "jpeg size=%u", *len);
    LISA_LOGI(TAG, "resolution=%ux%u", *width, *height);

    return 0;
}

void camera_bridge_release(void)
{
    if (s_jpeg) {
        image_jpeg_free(s_jpeg);
        s_jpeg = NULL;
    }
}
