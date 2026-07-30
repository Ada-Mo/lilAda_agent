#ifndef CAMERA_BRIDGE_H
#define CAMERA_BRIDGE_H

#include <stdint.h>

int camera_bridge_init(void);

/*
 * Capture one RGB565 frame and encode it as JPEG.
 *
 * The returned JPEG remains owned by camera_bridge and is valid until the
 * next capture or camera_bridge_release().
 */
int camera_bridge_capture_jpeg(uint8_t **jpeg, uint32_t *len,
                               uint16_t *width, uint16_t *height);

void camera_bridge_release(void);

#endif
