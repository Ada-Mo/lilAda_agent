#ifndef WHISPER_BRIDGE_H
#define WHISPER_BRIDGE_H

#include <stddef.h>
#include <stdint.h>

int whisper_bridge_start_record(void);
void whisper_bridge_push_pcm(const int16_t *samples, size_t sample_count);

#endif
