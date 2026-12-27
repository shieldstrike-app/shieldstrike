package io.github.shieldstrike.app.core;

import java.net.URI;
import java.net.URISyntaxException;
import java.util.HashMap;
import java.util.Locale;
import java.util.Map;

/**
 * Pure-Java schema validator for ShieldStrike's HTTPS failover discovery manifest
 * ({@code endpoints.json}). Has zero Android framework dependencies so it runs
 * deterministically both inside {@code BlocklistSyncWorker} and pure-JVM JUnit tests.
 */
public final class EndpointDiscoveryValidator {

    private static final int MAX_MANIFEST_CHARS = 16_384;
    private static final int MAX_URL_LENGTH = 512;

    private EndpointDiscoveryValidator() {
    }

    public static final class DiscoveryEndpoints {
        public final String primaryApiBaseUrl;
        public final String mirrorBlocklistUrl;
        public final String mirrorContentBaseUrl;
        public final String donateUrl;

        public DiscoveryEndpoints(
                String primaryApiBaseUrl,
                String mirrorBlocklistUrl,
                String mirrorContentBaseUrl,
                String donateUrl
        ) {
            this.primaryApiBaseUrl = primaryApiBaseUrl;
            this.mirrorBlocklistUrl = mirrorBlocklistUrl;
            this.mirrorContentBaseUrl = mirrorContentBaseUrl;
            this.donateUrl = donateUrl;
        }
    }

    /**
     * Parses and strictly validates an {@code endpoints.json} payload.
     *
     * <p>Requires valid HTTPS URLs (never {@code http://}, credentials, or malformed hosts)
     * for {@code primaryApiBaseUrl}, {@code mirrorBlocklistUrl}, and {@code mirrorContentBaseUrl}.
     *
     * @return validated {@link DiscoveryEndpoints} or {@code null} if invalid.
     */
    public static DiscoveryEndpoints parseAndValidate(String rawJson) {
        if (rawJson == null || rawJson.isEmpty() || rawJson.length() > MAX_MANIFEST_CHARS) {
            return null;
        }
        Map<String, String> stringFields = extractTopLevelStringFields(rawJson);
        if (stringFields == null) {
            return null;
        }

        String primaryApi = validateHttpsUrl(stringFields.get("primaryApiBaseUrl"), true);
        String mirrorBlocklist = validateHttpsUrl(stringFields.get("mirrorBlocklistUrl"), false);
        String mirrorContent = validateHttpsUrl(stringFields.get("mirrorContentBaseUrl"), true);

        if (primaryApi == null || mirrorBlocklist == null || mirrorContent == null) {
            return null;
        }

        String rawDonate = stringFields.get("donateUrl");
        String donate = null;
        if (rawDonate != null && !rawDonate.trim().isEmpty()) {
            donate = validateHttpsUrl(rawDonate, true);
            if (donate == null) {
                return null;
            }
        }

        return new DiscoveryEndpoints(primaryApi, mirrorBlocklist, mirrorContent, donate);
    }

    /**
     * Validates a strict public HTTPS URL (no userinfo, no whitespace, valid host).
     */
    public static String validateHttpsUrl(String rawUrl, boolean stripTrailingSlash) {
        if (rawUrl == null) {
            return null;
        }
        String trimmed = rawUrl.trim();
        if (trimmed.isEmpty() || trimmed.length() > MAX_URL_LENGTH) {
            return null;
        }
        for (int i = 0; i < trimmed.length(); i++) {
            char c = trimmed.charAt(i);
            if (c <= 0x20 || c == 0x7F) {
                return null;
            }
        }

        URI uri;
        try {
            uri = new URI(trimmed);
        } catch (URISyntaxException ex) {
            return null;
        }

        String scheme = uri.getScheme();
        if (scheme == null || !"https".equalsIgnoreCase(scheme)) {
            return null;
        }
        if (uri.getRawUserInfo() != null) {
            return null;
        }
        String host = uri.getHost();
        if (host == null || host.isEmpty()) {
            return null;
        }
        String lowerHost = host.toLowerCase(Locale.ROOT);
        if ("localhost".equals(lowerHost) || lowerHost.endsWith(".local") || lowerHost.indexOf('.') <= 0) {
            return null;
        }
        int port = uri.getPort();
        if (port < -1 || port == 0 || port > 65535) {
            return null;
        }

        String normalized = trimmed;
        if (stripTrailingSlash) {
            while (normalized.endsWith("/")) {
                normalized = normalized.substring(0, normalized.length() - 1);
            }
        }
        return normalized;
    }

    /**
     * Validates an API base URL configured from the app environment.
     * Allows HTTPS always, and permits cleartext HTTP strictly for explicit debug
     * local/LAN hosts ({@code 127.0.0.1}, {@code localhost}, {@code 192.168.66.100})
     * when {@code allowDebugCleartextLocal} is {@code true}.
     */
    public static String validateConfiguredApiBaseUrl(String rawUrl, boolean allowDebugCleartextLocal) {
        String https = validateHttpsUrl(rawUrl, true);
        if (https != null) {
            return https;
        }
        if (!allowDebugCleartextLocal || rawUrl == null) {
            return null;
        }
        String trimmed = rawUrl.trim();
        if (trimmed.isEmpty() || trimmed.length() > MAX_URL_LENGTH) {
            return null;
        }
        URI uri;
        try {
            uri = new URI(trimmed);
        } catch (URISyntaxException ex) {
            return null;
        }
        if (!"http".equalsIgnoreCase(uri.getScheme()) || uri.getRawUserInfo() != null) {
            return null;
        }
        String host = uri.getHost();
        if (host == null) {
            return null;
        }
        String lowerHost = host.toLowerCase(Locale.ROOT);
        if (!"127.0.0.1".equals(lowerHost)
                && !"localhost".equals(lowerHost)
                && !"192.168.66.100".equals(lowerHost)) {
            return null;
        }
        String normalized = trimmed;
        while (normalized.endsWith("/")) {
            normalized = normalized.substring(0, normalized.length() - 1);
        }
        return normalized;
    }

    /**
     * Minimal RFC 8259 top-level JSON object string-property parser.
     * Rejects non-object inputs, unclosed strings, and malformed syntax.
     */
    private static Map<String, String> extractTopLevelStringFields(String json) {
        JsonCursor cursor = new JsonCursor(json);
        cursor.skipWs();
        if (!cursor.consume('{')) {
            return null;
        }

        Map<String, String> result = new HashMap<>();
        cursor.skipWs();
        if (cursor.consume('}')) {
            cursor.skipWs();
            return cursor.isAtEnd() ? result : null;
        }

        while (true) {
            cursor.skipWs();
            String key = cursor.readString();
            if (key == null) {
                return null;
            }
            if ("__proto__".equals(key) || "constructor".equals(key) || "prototype".equals(key)) {
                return null;
            }
            cursor.skipWs();
            if (!cursor.consume(':')) {
                return null;
            }
            cursor.skipWs();
            char peek = cursor.peek();
            if (peek == '"') {
                String value = cursor.readString();
                if (value == null) {
                    return null;
                }
                result.put(key, value);
            } else {
                if (!cursor.skipValue(0)) {
                    return null;
                }
            }
            cursor.skipWs();
            if (cursor.consume(',')) {
                continue;
            }
            if (cursor.consume('}')) {
                break;
            }
            return null;
        }

        cursor.skipWs();
        return cursor.isAtEnd() ? result : null;
    }

    private static final class JsonCursor {
        private static final int MAX_DEPTH = 16;
        private final String src;
        private final int len;
        private int pos = 0;

        JsonCursor(String src) {
            this.src = src;
            this.len = src.length();
        }

        boolean isAtEnd() {
            return pos >= len;
        }

        char peek() {
            return pos < len ? src.charAt(pos) : '\0';
        }

        void skipWs() {
            while (pos < len) {
                char c = src.charAt(pos);
                if (c == ' ' || c == '\t' || c == '\r' || c == '\n') {
                    pos++;
                } else {
                    break;
                }
            }
        }

        boolean consume(char expected) {
            if (pos < len && src.charAt(pos) == expected) {
                pos++;
                return true;
            }
            return false;
        }

        String readString() {
            if (!consume('"')) {
                return null;
            }
            StringBuilder sb = new StringBuilder();
            while (pos < len) {
                char c = src.charAt(pos++);
                if (c == '"') {
                    return sb.toString();
                }
                if (c < 0x20) {
                    return null;
                }
                if (c == '\\') {
                    if (pos >= len) {
                        return null;
                    }
                    char esc = src.charAt(pos++);
                    switch (esc) {
                        case '"':
                            sb.append('"');
                            break;
                        case '\\':
                            sb.append('\\');
                            break;
                        case '/':
                            sb.append('/');
                            break;
                        case 'b':
                            sb.append('\b');
                            break;
                        case 'f':
                            sb.append('\f');
                            break;
                        case 'n':
                            sb.append('\n');
                            break;
                        case 'r':
                            sb.append('\r');
                            break;
                        case 't':
                            sb.append('\t');
                            break;
                        case 'u':
                            if (pos + 4 > len) {
                                return null;
                            }
                            String hex = src.substring(pos, pos + 4);
                            try {
                                sb.append((char) Integer.parseInt(hex, 16));
                            } catch (NumberFormatException ex) {
                                return null;
                            }
                            pos += 4;
                            break;
                        default:
                            return null;
                    }
                } else {
                    sb.append(c);
                }
            }
            return null;
        }

        boolean skipValue(int depth) {
            if (depth > MAX_DEPTH) {
                return false;
            }
            skipWs();
            if (pos >= len) {
                return false;
            }
            char c = src.charAt(pos);
            if (c == '"') {
                return readString() != null;
            }
            if (c == '{') {
                pos++;
                skipWs();
                if (consume('}')) {
                    return true;
                }
                while (true) {
                    skipWs();
                    if (readString() == null) {
                        return false;
                    }
                    skipWs();
                    if (!consume(':')) {
                        return false;
                    }
                    if (!skipValue(depth + 1)) {
                        return false;
                    }
                    skipWs();
                    if (consume(',')) {
                        continue;
                    }
                    return consume('}');
                }
            }
            if (c == '[') {
                pos++;
                skipWs();
                if (consume(']')) {
                    return true;
                }
                while (true) {
                    if (!skipValue(depth + 1)) {
                        return false;
                    }
                    skipWs();
                    if (consume(',')) {
                        continue;
                    }
                    return consume(']');
                }
            }
            if (src.startsWith("true", pos)) {
                pos += 4;
                return true;
            }
            if (src.startsWith("false", pos)) {
                pos += 5;
                return true;
            }
            if (src.startsWith("null", pos)) {
                pos += 4;
                return true;
            }
            // Number
            int start = pos;
            if (consume('-')) {
                // optional sign
            }
            if (pos >= len || !isDigit(src.charAt(pos))) {
                return false;
            }
            while (pos < len && isDigit(src.charAt(pos))) {
                pos++;
            }
            if (consume('.')) {
                if (pos >= len || !isDigit(src.charAt(pos))) {
                    return false;
                }
                while (pos < len && isDigit(src.charAt(pos))) {
                    pos++;
                }
            }
            if (pos < len && (src.charAt(pos) == 'e' || src.charAt(pos) == 'E')) {
                pos++;
                if (pos < len && (src.charAt(pos) == '+' || src.charAt(pos) == '-')) {
                    pos++;
                }
                if (pos >= len || !isDigit(src.charAt(pos))) {
                    return false;
                }
                while (pos < len && isDigit(src.charAt(pos))) {
                    pos++;
                }
            }
            return pos > start;
        }

        private static boolean isDigit(char c) {
            return c >= '0' && c <= '9';
        }
    }
}
