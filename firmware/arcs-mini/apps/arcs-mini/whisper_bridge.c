#include "whisper_bridge.h"

#include <stdbool.h>
#include <stdint.h>
#include <stdio.h>
#include <string.h>

#include "FreeRTOS.h"
#include "semphr.h"
#include "task.h"

#define TAG "whisper_bridge"
#include "HTTPCUsr_api.h"
#include "cJSON.h"
#include "claude_bridge.h"
#include "lisa_log.h"
#include "lisa_mem.h"
#include "sys_init.h"
#include "sysheap.h"

#ifndef WHISPER_ASR_URL
#define WHISPER_ASR_URL ""
#endif

#ifndef WHISPER_ASR_TOKEN
#define WHISPER_ASR_TOKEN ""
#endif

#ifndef WHISPER_DEVICE_ID
#define WHISPER_DEVICE_ID "arcs-mini"
#endif

#define WHISPER_SAMPLE_RATE 16000U
#define WHISPER_SAMPLE_BITS 16U
#define WHISPER_CHANNELS 1U
#define WHISPER_MAX_RECORD_MS 8000U
#define WHISPER_SPEECH_START_TIMEOUT_MS 3000U
#define WHISPER_WAKE_IGNORE_MS 300U
#define WHISPER_RMS_WINDOW_MS 20U
#define WHISPER_SPEECH_RMS_THRESHOLD 500U
#define WHISPER_SPEECH_CONFIRM_MS 100U
#define WHISPER_SILENCE_END_MS 1000U
#define WHISPER_WAV_HEADER_SIZE 44U
#define WHISPER_PCM_CAPACITY \
    (WHISPER_SAMPLE_RATE * (WHISPER_SAMPLE_BITS / 8U) * WHISPER_MAX_RECORD_MS / 1000U)
#define WHISPER_SPEECH_START_TIMEOUT_SAMPLES \
    (WHISPER_SAMPLE_RATE * WHISPER_SPEECH_START_TIMEOUT_MS / 1000U)
#define WHISPER_WAKE_IGNORE_SAMPLES \
    (WHISPER_SAMPLE_RATE * WHISPER_WAKE_IGNORE_MS / 1000U)
#define WHISPER_RMS_WINDOW_SAMPLES \
    (WHISPER_SAMPLE_RATE * WHISPER_RMS_WINDOW_MS / 1000U)
#define WHISPER_SPEECH_CONFIRM_WINDOWS \
    (WHISPER_SPEECH_CONFIRM_MS / WHISPER_RMS_WINDOW_MS)
#define WHISPER_SILENCE_END_SAMPLES \
    (WHISPER_SAMPLE_RATE * WHISPER_SILENCE_END_MS / 1000U)
#define WHISPER_RMS_LOG_INTERVAL_WINDOWS 10U
#define WHISPER_RESPONSE_MAX 4096U
#define WHISPER_HEADER_MAX 512U
#define WHISPER_UPLOAD_CHUNK_MAX 4096U
#define WHISPER_HTTP_TIMEOUT_SECONDS 30U
#define WHISPER_TASK_STACK 8192U
#define WHISPER_TASK_PRIORITY 5U

typedef enum {
    WHISPER_STATE_IDLE = 0,
    WHISPER_STATE_WAKEUP,
    WHISPER_STATE_WAIT_SPEECH,
    WHISPER_STATE_RECORDING,
    WHISPER_STATE_UPLOADING,
} whisper_state_t;

typedef struct {
    const uint8_t *buffer;
    uint32_t total;
    uint32_t offset;
} whisper_upload_ctx_t;

static uint8_t *s_wav_buffer;
static size_t s_pcm_bytes;
static size_t s_wake_ignore_samples;
static size_t s_wait_speech_samples;
static size_t s_silence_samples;
static size_t s_rms_window_samples;
static size_t s_speech_confirm_windows;
static size_t s_rms_log_windows;
static uint64_t s_rms_sum_squares;
static int16_t s_rms_window[WHISPER_RMS_WINDOW_SAMPLES];
static bool s_has_speech;
static whisper_state_t s_state;
static SemaphoreHandle_t s_lock;
static TaskHandle_t s_task;
static char s_headers[WHISPER_HEADER_MAX];
static whisper_upload_ctx_t *s_upload_ctx;

static void write_le16(uint8_t *dst, uint16_t value)
{
    dst[0] = (uint8_t)(value & 0xFFU);
    dst[1] = (uint8_t)((value >> 8) & 0xFFU);
}

static void write_le32(uint8_t *dst, uint32_t value)
{
    dst[0] = (uint8_t)(value & 0xFFU);
    dst[1] = (uint8_t)((value >> 8) & 0xFFU);
    dst[2] = (uint8_t)((value >> 16) & 0xFFU);
    dst[3] = (uint8_t)((value >> 24) & 0xFFU);
}

static uint32_t whisper_isqrt_u64(uint64_t value)
{
    uint64_t result = 0;
    uint64_t bit = UINT64_C(1) << 62;

    while (bit > value) {
        bit >>= 2;
    }
    while (bit != 0U) {
        if (value >= result + bit) {
            value -= result + bit;
            result = (result >> 1) + bit;
        } else {
            result >>= 1;
        }
        bit >>= 2;
    }

    return (uint32_t)result;
}

static void whisper_reset_rms_window_locked(void)
{
    s_rms_window_samples = 0;
    s_rms_sum_squares = 0;
}

static void whisper_reset_capture_locked(void)
{
    s_pcm_bytes = 0;
    s_wake_ignore_samples = 0;
    s_wait_speech_samples = 0;
    s_silence_samples = 0;
    s_speech_confirm_windows = 0;
    s_rms_log_windows = 0;
    s_has_speech = false;
    whisper_reset_rms_window_locked();
}

static size_t whisper_append_pcm_locked(const int16_t *samples, size_t sample_count)
{
    size_t available_samples = (WHISPER_PCM_CAPACITY - s_pcm_bytes) / sizeof(int16_t);
    size_t copy_samples = sample_count < available_samples ? sample_count : available_samples;

    if (copy_samples > 0U) {
        memcpy(s_wav_buffer + WHISPER_WAV_HEADER_SIZE + s_pcm_bytes,
               samples,
               copy_samples * sizeof(int16_t));
        s_pcm_bytes += copy_samples * sizeof(int16_t);
    }
    return copy_samples;
}

static void whisper_write_wav_header(size_t pcm_bytes)
{
    uint8_t *header = s_wav_buffer;
    uint32_t byte_rate = WHISPER_SAMPLE_RATE * WHISPER_CHANNELS * (WHISPER_SAMPLE_BITS / 8U);
    uint16_t block_align = WHISPER_CHANNELS * (WHISPER_SAMPLE_BITS / 8U);

    memcpy(header, "RIFF", 4);
    write_le32(header + 4, (uint32_t)(36U + pcm_bytes));
    memcpy(header + 8, "WAVE", 4);
    memcpy(header + 12, "fmt ", 4);
    write_le32(header + 16, 16U);
    write_le16(header + 20, 1U);
    write_le16(header + 22, WHISPER_CHANNELS);
    write_le32(header + 24, WHISPER_SAMPLE_RATE);
    write_le32(header + 28, byte_rate);
    write_le16(header + 32, block_align);
    write_le16(header + 34, WHISPER_SAMPLE_BITS);
    memcpy(header + 36, "data", 4);
    write_le32(header + 40, (uint32_t)pcm_bytes);
}

static void *whisper_headers_cb(void)
{
    return s_headers;
}

static PostData whisper_upload_get_post_data(void)
{
    PostData post_data = {.pData = NULL, .pLength = 0};
    whisper_upload_ctx_t *ctx = s_upload_ctx;
    uint32_t remaining;
    uint32_t chunk_size;

    if (ctx == NULL || ctx->offset >= ctx->total) {
        return post_data;
    }

    remaining = ctx->total - ctx->offset;
    chunk_size = remaining < WHISPER_UPLOAD_CHUNK_MAX ? remaining : WHISPER_UPLOAD_CHUNK_MAX;
    post_data.pData = (void *)(ctx->buffer + ctx->offset);
    post_data.pLength = (int32_t)chunk_size;

    LISA_LOGI(TAG, "upload chunk: offset=%u size=%u",
              (unsigned int)ctx->offset,
              (unsigned int)chunk_size);
    ctx->offset += chunk_size;
    return post_data;
}

static int whisper_parse_response(const char *response, size_t response_len)
{
    cJSON *root;
    cJSON *ok;
    cJSON *text;
    cJSON *data;
    int ret = -1;

    root = cJSON_ParseWithLength(response, response_len);
    if (root == NULL) {
        LISA_LOGE(TAG, "invalid JSON response");
        return -1;
    }

    ok = cJSON_GetObjectItem(root, "ok");
    if (cJSON_IsFalse(ok)) {
        cJSON *error = cJSON_GetObjectItem(root, "error");
        LISA_LOGE(TAG, "Whisper rejected audio: %s",
                  cJSON_IsString(error) ? error->valuestring : "unknown error");
        goto exit;
    }

    text = cJSON_GetObjectItem(root, "text");
    if (!cJSON_IsString(text)) {
        data = cJSON_GetObjectItem(root, "data");
        if (cJSON_IsObject(data)) {
            text = cJSON_GetObjectItem(data, "text");
        }
    }

    if (!cJSON_IsString(text) || text->valuestring == NULL || text->valuestring[0] == '\0') {
        LISA_LOGW(TAG, "Whisper returned no speech");
        goto exit;
    }

    LISA_LOGI(TAG, "transcript received, bytes=%u", (unsigned int)strlen(text->valuestring));
    ret = claude_bridge_submit_text(text->valuestring);

exit:
    cJSON_Delete(root);
    return ret;
}

static int whisper_upload_wav(size_t pcm_bytes)
{
    HTTPParameters *http_param;
    HTTP_CLIENT http_client = {0};
    whisper_upload_ctx_t upload_ctx = {0};
    char *response = NULL;
    uint32_t total_bytes = (uint32_t)(WHISPER_WAV_HEADER_SIZE + pcm_bytes);
    uint32_t first_chunk_size = 0;
    uint32_t received = 0;
    uint32_t response_len = 0;
    int ret = -1;

    if (WHISPER_ASR_URL[0] == '\0') {
        LISA_LOGE(TAG, "Whisper URL is not configured");
        return -1;
    }

    whisper_write_wav_header(pcm_bytes);
    LISA_LOGI(TAG, "uploading wav, bytes=%u",
              (unsigned int)total_bytes);
    http_param = lisa_mem_calloc(1, sizeof(*http_param));
    if (http_param == NULL) {
        return -1;
    }

    if (snprintf(http_param->Uri, sizeof(http_param->Uri), "%s", WHISPER_ASR_URL) >=
        (int)sizeof(http_param->Uri)) {
        LISA_LOGE(TAG, "Whisper URL is too long");
        goto exit;
    }

    http_param->HttpVerb = VerbPost;
    http_param->nTimeout = WHISPER_HTTP_TIMEOUT_SECONDS;
    while (first_chunk_size < total_bytes &&
           first_chunk_size < WHISPER_UPLOAD_CHUNK_MAX &&
           s_wav_buffer[first_chunk_size] != '\0') {
        first_chunk_size++;
    }
    if (first_chunk_size == 0U ||
        first_chunk_size >= total_bytes ||
        first_chunk_size >= WHISPER_UPLOAD_CHUNK_MAX) {
        LISA_LOGE(TAG, "cannot prepare binary upload first chunk");
        goto exit;
    }

    http_param->pData = s_wav_buffer;
    http_param->pLength = total_bytes;
    upload_ctx.buffer = s_wav_buffer;
    upload_ctx.total = total_bytes;
    upload_ctx.offset = first_chunk_size;

    if (HTTPC_open(http_param) != 0) {
        LISA_LOGE(TAG, "HTTPC_open failed");
        goto exit;
    }

    LISA_LOGI(TAG, "upload chunk: offset=0 size=%u", (unsigned int)first_chunk_size);
    s_upload_ctx = &upload_ctx;
    if (HTTPC_request_r(http_param, whisper_headers_cb, whisper_upload_get_post_data) != 0) {
        s_upload_ctx = NULL;
        LISA_LOGE(TAG, "Whisper request failed");
        HTTPC_close(http_param);
        goto exit;
    }
    s_upload_ctx = NULL;
    if (upload_ctx.offset != total_bytes) {
        LISA_LOGE(TAG, "Whisper upload incomplete: bytes=%u total=%u",
                  (unsigned int)upload_ctx.offset,
                  (unsigned int)total_bytes);
        HTTPC_close(http_param);
        goto exit;
    }
    LISA_LOGI(TAG, "upload finished: bytes=%u", (unsigned int)upload_ctx.offset);

    if (HTTPC_get_request_info(http_param, &http_client) != 0) {
        LISA_LOGE(TAG, "cannot read Whisper response metadata");
        HTTPC_close(http_param);
        goto exit;
    }

    if (http_client.HTTPStatusCode < 200U || http_client.HTTPStatusCode >= 300U) {
        LISA_LOGE(TAG, "Whisper HTTP status: %u", (unsigned int)http_client.HTTPStatusCode);
        HTTPC_close(http_param);
        goto exit;
    }

    if (http_client.TotalResponseBodyLength >= WHISPER_RESPONSE_MAX) {
        LISA_LOGE(TAG, "Whisper response is too large: %u",
                  (unsigned int)http_client.TotalResponseBodyLength);
        HTTPC_close(http_param);
        goto exit;
    }

    response = lisa_mem_calloc(1, WHISPER_RESPONSE_MAX);
    if (response == NULL) {
        HTTPC_close(http_param);
        goto exit;
    }

    while (response_len < WHISPER_RESPONSE_MAX - 1U) {
        uint32_t remaining = WHISPER_RESPONSE_MAX - 1U - response_len;
        int read_ret = HTTPC_read(http_param, response + response_len, remaining, &received);

        if (received > 0U) {
            response_len += received;
        }
        if (read_ret != 0 || received == 0U ||
            (http_client.TotalResponseBodyLength > 0U &&
             response_len >= http_client.TotalResponseBodyLength)) {
            break;
        }
    }

    HTTPC_close(http_param);
    if (response_len == 0U) {
        LISA_LOGE(TAG, "Whisper returned an empty response");
        goto exit;
    }

    ret = whisper_parse_response(response, response_len);

exit:
    s_upload_ctx = NULL;
    if (response != NULL) {
        lisa_mem_free(response);
    }
    lisa_mem_free(http_param);
    return ret;
}

static void whisper_finish_recording_locked(const char *reason, bool upload)
{
    if (s_state != WHISPER_STATE_WAIT_SPEECH &&
        s_state != WHISPER_STATE_RECORDING) {
        return;
    }

    LISA_LOGI(TAG, "recording finished reason=%s, pcm_bytes=%u", reason,
              (unsigned int)s_pcm_bytes);
    if (upload && s_has_speech && s_pcm_bytes > 0U) {
        s_state = WHISPER_STATE_UPLOADING;
        xTaskNotifyGive(s_task);
        return;
    }

    s_state = WHISPER_STATE_IDLE;
    whisper_reset_capture_locked();
}

int whisper_bridge_start_record(void)
{
    LISA_LOGI(TAG,
              "start requested state=%d lock=%p buffer=%p task=%p url_ready=%d",
              s_state, (void *)s_lock, (void *)s_wav_buffer, (void *)s_task,
              WHISPER_ASR_URL[0] != '\0');

    if (s_lock == NULL || s_wav_buffer == NULL || s_task == NULL || WHISPER_ASR_URL[0] == '\0') {
        LISA_LOGE(TAG, "bridge is unavailable");
        return -1;
    }

    if (xSemaphoreTake(s_lock, pdMS_TO_TICKS(100)) != pdTRUE) {
        LISA_LOGW(TAG, "start rejected: mutex timeout, state=%d", s_state);
        return -1;
    }

    if (s_state != WHISPER_STATE_IDLE) {
        LISA_LOGW(TAG, "current state rejected, state=%d", s_state);
        xSemaphoreGive(s_lock);
        return -1;
    }

    whisper_reset_capture_locked();
    s_state = WHISPER_STATE_WAKEUP;
    xSemaphoreGive(s_lock);

    LISA_LOGI(TAG, "recording started");
    return 0;
}

void whisper_bridge_push_pcm(const int16_t *samples, size_t sample_count)
{
    size_t sample_index = 0;

    if (samples == NULL || sample_count == 0U || s_lock == NULL ||
        xSemaphoreTake(s_lock, 0) != pdTRUE) {
        return;
    }

    if (s_state != WHISPER_STATE_WAKEUP &&
        s_state != WHISPER_STATE_WAIT_SPEECH &&
        s_state != WHISPER_STATE_RECORDING) {
        xSemaphoreGive(s_lock);
        return;
    }

    if (s_state == WHISPER_STATE_WAKEUP) {
        size_t ignore_remaining = WHISPER_WAKE_IGNORE_SAMPLES - s_wake_ignore_samples;
        size_t ignore_samples = sample_count < ignore_remaining ? sample_count : ignore_remaining;

        s_wake_ignore_samples += ignore_samples;
        sample_index += ignore_samples;
        if (s_wake_ignore_samples >= WHISPER_WAKE_IGNORE_SAMPLES) {
            s_state = WHISPER_STATE_WAIT_SPEECH;
            whisper_reset_rms_window_locked();
            LISA_LOGI(TAG, "waiting speech");
        }
    }

    while (sample_index < sample_count &&
           (s_state == WHISPER_STATE_WAIT_SPEECH ||
            s_state == WHISPER_STATE_RECORDING)) {
        int16_t sample = samples[sample_index++];
        int32_t sample_value = sample;
        uint64_t sample_square = (uint64_t)(sample_value * sample_value);

        s_rms_window[s_rms_window_samples++] = sample;
        s_rms_sum_squares += sample_square;

        if (s_state == WHISPER_STATE_RECORDING) {
            whisper_append_pcm_locked(&sample, 1U);
            if (s_pcm_bytes >= WHISPER_PCM_CAPACITY) {
                whisper_finish_recording_locked("maximum duration", true);
                break;
            }
        }

        if (s_rms_window_samples >= WHISPER_RMS_WINDOW_SAMPLES) {
            uint32_t rms = whisper_isqrt_u64(
                s_rms_sum_squares / WHISPER_RMS_WINDOW_SAMPLES);

            s_rms_log_windows++;
            if (s_rms_log_windows >= WHISPER_RMS_LOG_INTERVAL_WINDOWS) {
                LISA_LOGI(TAG, "rms=%u", (unsigned int)rms);
                s_rms_log_windows = 0;
            }

            if (s_state == WHISPER_STATE_WAIT_SPEECH) {
                s_wait_speech_samples += WHISPER_RMS_WINDOW_SAMPLES;
                if (rms >= WHISPER_SPEECH_RMS_THRESHOLD) {
                    whisper_append_pcm_locked(s_rms_window, WHISPER_RMS_WINDOW_SAMPLES);
                    s_speech_confirm_windows++;
                    if (s_speech_confirm_windows >= WHISPER_SPEECH_CONFIRM_WINDOWS) {
                        s_has_speech = true;
                        s_silence_samples = 0;
                        s_state = WHISPER_STATE_RECORDING;
                        LISA_LOGI(TAG, "speech detected rms=%u", (unsigned int)rms);
                    }
                } else {
                    s_pcm_bytes = 0;
                    s_speech_confirm_windows = 0;
                }

                if (s_state == WHISPER_STATE_WAIT_SPEECH &&
                    s_wait_speech_samples >= WHISPER_SPEECH_START_TIMEOUT_SAMPLES &&
                    s_speech_confirm_windows == 0U) {
                    whisper_finish_recording_locked("speech start timeout", false);
                }
            } else if (rms >= WHISPER_SPEECH_RMS_THRESHOLD) {
                s_silence_samples = 0;
            } else {
                s_silence_samples += WHISPER_RMS_WINDOW_SAMPLES;
                if (s_silence_samples >= WHISPER_SILENCE_END_SAMPLES) {
                    whisper_finish_recording_locked("silence", true);
                }
            }

            whisper_reset_rms_window_locked();
        }
    }

    xSemaphoreGive(s_lock);
}

static void whisper_bridge_task(void *argument)
{
    size_t pcm_bytes;

    (void)argument;
    while (true) {
        ulTaskNotifyTake(pdTRUE, portMAX_DELAY);

        if (xSemaphoreTake(s_lock, portMAX_DELAY) != pdTRUE) {
            continue;
        }
        if (s_state != WHISPER_STATE_UPLOADING) {
            xSemaphoreGive(s_lock);
            continue;
        }
        pcm_bytes = s_pcm_bytes;
        xSemaphoreGive(s_lock);

        whisper_upload_wav(pcm_bytes);

        xSemaphoreTake(s_lock, portMAX_DELAY);
        s_state = WHISPER_STATE_IDLE;
        whisper_reset_capture_locked();
        xSemaphoreGive(s_lock);
    }
}

static int whisper_bridge_init(void)
{
    BaseType_t task_result;
    int header_len;

    if (WHISPER_ASR_URL[0] == '\0') {
        LISA_LOGW(TAG, "disabled: WHISPER_ASR_URL is empty");
        return 0;
    }

    s_wav_buffer = psram_malloc(WHISPER_WAV_HEADER_SIZE + WHISPER_PCM_CAPACITY);
    if (s_wav_buffer == NULL) {
        LISA_LOGE(TAG, "cannot allocate %u-byte PSRAM buffer",
                  (unsigned int)(WHISPER_WAV_HEADER_SIZE + WHISPER_PCM_CAPACITY));
        return -1;
    }

    s_lock = xSemaphoreCreateMutex();
    if (s_lock == NULL) {
        psram_free(s_wav_buffer);
        s_wav_buffer = NULL;
        return -1;
    }

    if (WHISPER_ASR_TOKEN[0] != '\0') {
        header_len = snprintf(s_headers,
                              sizeof(s_headers),
                              "Content-Type: audio/wav\r\n"
                              "Accept: application/json\r\n"
                              "Authorization: Bearer %s\r\n"
                              "X-Device-Id: %s",
                              WHISPER_ASR_TOKEN,
                              WHISPER_DEVICE_ID);
    } else {
        header_len = snprintf(s_headers,
                              sizeof(s_headers),
                              "Content-Type: audio/wav\r\n"
                              "Accept: application/json\r\n"
                              "X-Device-Id: %s",
                              WHISPER_DEVICE_ID);
    }
    if (header_len <= 0 || header_len >= (int)sizeof(s_headers)) {
        LISA_LOGE(TAG, "Whisper headers are too long");
        goto fail;
    }

    task_result = xTaskCreate(whisper_bridge_task,
                              "whisper_bridge",
                              WHISPER_TASK_STACK,
                              NULL,
                              WHISPER_TASK_PRIORITY,
                              &s_task);
    if (task_result != pdPASS) {
        LISA_LOGE(TAG, "cannot create worker task");
        goto fail;
    }

    LISA_LOGI(TAG, "enabled for %s", WHISPER_ASR_URL);
    return 0;

fail:
    vSemaphoreDelete(s_lock);
    s_lock = NULL;
    psram_free(s_wav_buffer);
    s_wav_buffer = NULL;
    return -1;
}

SYS_INIT(whisper_bridge_init, SYS_INIT_LEVEL_PRE_APPLICATION, 75);
