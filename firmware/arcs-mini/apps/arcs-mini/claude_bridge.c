#include <stdbool.h>
#include <stdio.h>
#include <string.h>

#include "FreeRTOS.h"
#include "queue.h"
#include "task.h"

#define TAG "claude_bridge"
#include "lisa_http.h"
#include "lisa_log.h"
#include "sys_init.h"

#include "cJSON.h"
#include "claude_bridge.h"
#include "claude_bridge_config.h"
#include "voice_cloud.h"
#include "voice_msg.h"

#define CLAUDE_BRIDGE_PROMPT_MAX 640
#define CLAUDE_BRIDGE_REPLY_MAX 2048
#define CLAUDE_BRIDGE_HEADER_MAX 512
#define CLAUDE_BRIDGE_QUEUE_DEPTH 1
#define CLAUDE_BRIDGE_TASK_STACK 6144
#define CLAUDE_BRIDGE_TASK_PRIORITY 5
#define CLAUDE_BRIDGE_HTTP_TIMEOUT_SECONDS 165

typedef struct {
    char prompt[CLAUDE_BRIDGE_PROMPT_MAX];
} claude_bridge_request_t;

typedef struct {
    char reply[CLAUDE_BRIDGE_REPLY_MAX];
    char error[192];
    bool ok;
} claude_bridge_response_t;

static QueueHandle_t s_request_queue;
static char s_iat_text[CLAUDE_BRIDGE_PROMPT_MAX];
static char s_headers[CLAUDE_BRIDGE_HEADER_MAX];

static void utf8_copy(char *dst, size_t dst_size, const char *src, size_t src_len)
{
    size_t copy_len;

    if (dst == NULL || dst_size == 0) {
        return;
    }

    dst[0] = '\0';
    if (src == NULL || src_len == 0) {
        return;
    }

    copy_len = src_len;
    if (copy_len >= dst_size) {
        copy_len = dst_size - 1;
    }

    if (copy_len < src_len) {
        while (copy_len > 0 && (((const unsigned char *)src)[copy_len] & 0xC0) == 0x80) {
            copy_len--;
        }
    }

    memcpy(dst, src, copy_len);
    dst[copy_len] = '\0';
}

static void *claude_bridge_headers_cb(void)
{
    return s_headers;
}

static void claude_bridge_response_cb(lisa_http_data_t *data)
{
    claude_bridge_response_t *response;
    cJSON *root;
    cJSON *ok;
    cJSON *output;
    cJSON *reply;
    cJSON *detail;
    cJSON *error;

    if (data == NULL || data->user == NULL || data->buf == NULL || data->len <= 0) {
        return;
    }

    response = (claude_bridge_response_t *)data->user;
    root = cJSON_ParseWithLength((const char *)data->buf, (size_t)data->len);
    if (root == NULL) {
        snprintf(response->error, sizeof(response->error), "invalid JSON response");
        return;
    }

    ok = cJSON_GetObjectItemCaseSensitive(root, "ok");
    output = cJSON_GetObjectItemCaseSensitive(root, "output");
    reply = cJSON_GetObjectItemCaseSensitive(root, "reply");
    detail = cJSON_GetObjectItemCaseSensitive(root, "detail");
    error = cJSON_GetObjectItemCaseSensitive(root, "error");

    if (cJSON_IsTrue(ok) && cJSON_IsString(output) && output->valuestring != NULL &&
        output->valuestring[0] != '\0') {
        utf8_copy(response->reply,
                  sizeof(response->reply),
                  output->valuestring,
                  strlen(output->valuestring));
        response->ok = true;
    } else if (cJSON_IsString(reply) && reply->valuestring != NULL &&
               reply->valuestring[0] != '\0') {
        utf8_copy(response->reply,
                  sizeof(response->reply),
                  reply->valuestring,
                  strlen(reply->valuestring));
        response->ok = true;
    } else if (cJSON_IsString(detail) && detail->valuestring != NULL) {
        utf8_copy(response->error,
                  sizeof(response->error),
                  detail->valuestring,
                  strlen(detail->valuestring));
    } else if (cJSON_IsString(error) && error->valuestring != NULL) {
        utf8_copy(response->error,
                  sizeof(response->error),
                  error->valuestring,
                  strlen(error->valuestring));
    } else {
        snprintf(response->error, sizeof(response->error), "empty Claude response");
    }

    cJSON_Delete(root);
}

static int claude_bridge_request(const char *prompt, claude_bridge_response_t *response)
{
    cJSON *root;
    char *body;
    int header_len;
    lisa_http_request_t request;
    lisa_http_t *http;
    lisa_http_err_e result;

    if (prompt == NULL || prompt[0] == '\0' || response == NULL) {
        return -1;
    }

    memset(response, 0, sizeof(*response));
    header_len = snprintf(s_headers,
                          sizeof(s_headers),
                          "Content-Type: application/json\r\nX-Device-Token: %s",
                          ADAVOICE_DEVICE_TOKEN);
    if (header_len <= 0 || header_len >= (int)sizeof(s_headers)) {
        snprintf(response->error, sizeof(response->error), "device token is too long");
        return -1;
    }

    root = cJSON_CreateObject();
    if (root == NULL || !cJSON_AddStringToObject(root, "prompt", prompt)) {
        cJSON_Delete(root);
        snprintf(response->error, sizeof(response->error), "cannot build request JSON");
        return -1;
    }

    body = cJSON_PrintUnformatted(root);
    cJSON_Delete(root);
    if (body == NULL) {
        snprintf(response->error, sizeof(response->error), "cannot encode request JSON");
        return -1;
    }

    memset(&request, 0, sizeof(request));
    request.method = LISA_HTTP_POST;
    request.url = (uint8_t *)ADAVOICE_DEVICE_URL;
    request.headers = (uint8_t *)claude_bridge_headers_cb;
    request.body = body;
    request.body_len = (int32_t)strlen(body);
    request.timeout = CLAUDE_BRIDGE_HTTP_TIMEOUT_SECONDS;
    request.user = response;
    request.on_data = claude_bridge_response_cb;

    http = lisa_http_init(&request);
    cJSON_free(body);
    if (http == NULL) {
        snprintf(response->error, sizeof(response->error), "HTTP initialization failed");
        return -1;
    }

    result = lisa_http_perform(http);
    lisa_http_cleanup(http);
    if (result != LISA_HTTP_OK) {
        snprintf(response->error, sizeof(response->error), "HTTP request failed: %d", result);
        return -1;
    }

    return response->ok ? 0 : -1;
}

static void claude_bridge_task(void *argument)
{
    claude_bridge_request_t request;
    claude_bridge_response_t response;

    (void)argument;
    while (true) {
        if (xQueueReceive(s_request_queue, &request, portMAX_DELAY) != pdTRUE) {
            continue;
        }

        LISA_LOGI(TAG, "requesting Claude, prompt bytes=%u", (unsigned int)strlen(request.prompt));
        if (claude_bridge_request(request.prompt, &response) == 0) {
            LISA_LOGI(TAG, "Claude reply received, bytes=%u", (unsigned int)strlen(response.reply));
            voice_cloud_tts_synth(response.reply);
        } else {
            LISA_LOGE(TAG, "Claude request failed: %s", response.error);
            voice_cloud_tts_synth("Claude 服务暂时不可用，请稍后再试");
        }
    }
}

int claude_bridge_submit_text(const char *text)
{
    claude_bridge_request_t request;

    if (text == NULL || text[0] == '\0' || s_request_queue == NULL) {
        return -1;
    }

    memset(&request, 0, sizeof(request));
    utf8_copy(request.prompt, sizeof(request.prompt), text, strlen(text));
    if (request.prompt[0] == '\0') {
        return -1;
    }

    if (xQueueOverwrite(s_request_queue, &request) != pdPASS) {
        LISA_LOGE(TAG, "request queue is unavailable");
        return -1;
    }

    return 0;
}

static void claude_bridge_voice_message(void *unused,
                                        uint32_t msg_id,
                                        void *data,
                                        uint32_t len,
                                        void *user_data)
{
    (void)unused;
    (void)user_data;

    if (msg_id == VOICE_MSG_CLOUD_IAT_START) {
        s_iat_text[0] = '\0';
        return;
    }

    if (msg_id == VOICE_MSG_CLOUD_IAT_UPDATE) {
        utf8_copy(s_iat_text, sizeof(s_iat_text), (const char *)data, len);
        LISA_LOGI(TAG, "ASR update, bytes=%u", (unsigned int)strlen(s_iat_text));
        return;
    }

    if (msg_id != VOICE_MSG_CLOUD_IAT_END || s_iat_text[0] == '\0') {
        return;
    }

    if (claude_bridge_submit_text(s_iat_text) != 0) {
        LISA_LOGE(TAG, "cannot submit cloud ASR text");
    }
    s_iat_text[0] = '\0';

    voice_cloud_chat_stop();
}

static int claude_bridge_init(void)
{
    BaseType_t task_result;
    int header_len;

    if (ADAVOICE_DEVICE_URL[0] == '\0' || ADAVOICE_DEVICE_TOKEN[0] == '\0') {
        LISA_LOGW(TAG, "disabled: ADAVOICE_DEVICE_URL or ADAVOICE_DEVICE_TOKEN is empty");
        return 0;
    }

    header_len = snprintf(s_headers,
                          sizeof(s_headers),
                          "Content-Type: application/json\r\nX-Device-Token: %s",
                          ADAVOICE_DEVICE_TOKEN);
    if (header_len <= 0 || header_len >= (int)sizeof(s_headers)) {
        LISA_LOGE(TAG, "disabled: device token is too long");
        return -1;
    }

    s_request_queue = xQueueCreate(CLAUDE_BRIDGE_QUEUE_DEPTH, sizeof(claude_bridge_request_t));
    if (s_request_queue == NULL) {
        LISA_LOGE(TAG, "cannot create request queue");
        return -1;
    }

    task_result = xTaskCreate(claude_bridge_task,
                              "claude_bridge",
                              CLAUDE_BRIDGE_TASK_STACK,
                              NULL,
                              CLAUDE_BRIDGE_TASK_PRIORITY,
                              NULL);
    if (task_result != pdPASS) {
        vQueueDelete(s_request_queue);
        s_request_queue = NULL;
        LISA_LOGE(TAG, "cannot create worker task");
        return -1;
    }

    voice_msg_sub(VOICE_MSG_CLOUD_IAT_START, claude_bridge_voice_message, NULL);
    voice_msg_sub(VOICE_MSG_CLOUD_IAT_UPDATE, claude_bridge_voice_message, NULL);
    voice_msg_sub(VOICE_MSG_CLOUD_IAT_END, claude_bridge_voice_message, NULL);
    LISA_LOGI(TAG, "enabled for %s", ADAVOICE_DEVICE_URL);
    return 0;
}

SYS_INIT(claude_bridge_init, SYS_INIT_LEVEL_PRE_APPLICATION, 80);
