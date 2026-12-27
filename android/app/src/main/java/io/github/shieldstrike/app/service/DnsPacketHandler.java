package io.github.shieldstrike.app.service;

import androidx.annotation.NonNull;
import androidx.annotation.Nullable;

import java.util.Arrays;
import java.util.Collections;
import java.util.HashSet;
import java.util.Locale;
import java.util.Set;

/**
 * Pure-Java RFC 1035 DNS &amp; IPv4/UDP packet parser, NXDOMAIN synthesizer, and
 * official SafeSearch / Restricted Mode VIP resolver.
 *
 * <p>Designed with strict defensive bounds checks on every header, label length,
 * and RFC 1035 compression pointer jump so malformed or truncated packets can never
 * throw out-of-bounds exceptions or loop infinitely.
 */
public final class DnsPacketHandler {

    public static final int DNS_HEADER_LENGTH = 12;
    public static final int DNS_PORT = 53;
    public static final int IPV4_MIN_HEADER_LENGTH = 20;
    public static final int UDP_HEADER_LENGTH = 8;
    public static final int IP_PROTOCOL_UDP = 17;

    public static final int QTYPE_A = 1;
    public static final int QTYPE_AAAA = 28;
    public static final int QTYPE_SVCB = 64;
    public static final int QTYPE_HTTPS = 65;
    public static final int QCLASS_IN = 1;

    public static final int RCODE_NOERROR = 0;
    public static final int RCODE_NXDOMAIN = 3;

    private static final int MAX_POINTER_JUMPS = 16;
    private static final int MAX_DOMAIN_NAME_LENGTH = 253;
    private static final int SAFESEARCH_TTL_SECONDS = 300;

    // Official forcesafesearch.google.com / restrictmoderate.youtube.com VIPs:
    // IPv4: 216.239.38.120, IPv6: 2001:4860:4802:32::78
    private static final byte[] GOOGLE_SAFESEARCH_IPV4 = new byte[]{
            (byte) 216, (byte) 239, (byte) 38, (byte) 120
    };
    private static final byte[] GOOGLE_SAFESEARCH_IPV6 = new byte[]{
            (byte) 0x20, (byte) 0x01, (byte) 0x48, (byte) 0x60,
            (byte) 0x48, (byte) 0x02, (byte) 0x00, (byte) 0x32,
            0x00, 0x00, 0x00, 0x00,
            0x00, 0x00, 0x00, (byte) 0x78
    };

    // Official strict.bing.com IPv4 VIP: 204.79.197.220
    private static final byte[] BING_STRICT_IPV4 = new byte[]{
            (byte) 204, (byte) 79, (byte) 197, (byte) 220
    };

    private static final Set<String> BING_HOSTS = Collections.unmodifiableSet(new HashSet<>(Arrays.asList(
            "bing.com",
            "www.bing.com",
            "m.bing.com"
    )));

    private static final Set<String> YOUTUBE_HOSTS = Collections.unmodifiableSet(new HashSet<>(Arrays.asList(
            "youtube.com",
            "www.youtube.com",
            "m.youtube.com",
            "youtubei.googleapis.com",
            "youtube.googleapis.com",
            "www.youtube-nocookie.com"
    )));

    private DnsPacketHandler() {
        // Static utility class.
    }

    public static final class UdpPacket {
        public final byte[] srcIp;
        public final byte[] dstIp;
        public final int srcPort;
        public final int dstPort;
        public final byte[] payload;

        public UdpPacket(byte[] srcIp, byte[] dstIp, int srcPort, int dstPort, byte[] payload) {
            this.srcIp = srcIp;
            this.dstIp = dstIp;
            this.srcPort = srcPort;
            this.dstPort = dstPort;
            this.payload = payload;
        }
    }

    public static final class DnsQuery {
        public final int transactionId;
        public final int flags;
        public final String qname;
        public final int qtype;
        public final int qclass;
        public final int questionEndOffset;

        public DnsQuery(
                int transactionId,
                int flags,
                @NonNull String qname,
                int qtype,
                int qclass,
                int questionEndOffset
        ) {
            this.transactionId = transactionId;
            this.flags = flags;
            this.qname = qname;
            this.qtype = qtype;
            this.qclass = qclass;
            this.questionEndOffset = questionEndOffset;
        }
    }

    public static final class SafeSearchTarget {
        public final String provider;
        public final byte[] ipv4;
        @Nullable
        public final byte[] ipv6;

        public SafeSearchTarget(@NonNull String provider, @NonNull byte[] ipv4, @Nullable byte[] ipv6) {
            this.provider = provider;
            this.ipv4 = ipv4;
            this.ipv6 = ipv6;
        }
    }

    // -------------------------------------------------------------------------
    // IPv4 / UDP Envelope Parsing & Response Synthesis
    // -------------------------------------------------------------------------

    @Nullable
    public static UdpPacket parseIpv4UdpPacket(@Nullable byte[] packet, int length) {
        if (packet == null || length < IPV4_MIN_HEADER_LENGTH + UDP_HEADER_LENGTH || length > packet.length) {
            return null;
        }
        int version = (packet[0] >>> 4) & 0x0F;
        if (version != 4) {
            return null;
        }
        int ihl = (packet[0] & 0x0F) * 4;
        if (ihl < IPV4_MIN_HEADER_LENGTH || ihl + UDP_HEADER_LENGTH > length) {
            return null;
        }
        int ipTotalLen = readUInt16(packet, 2);
        if (ipTotalLen < ihl + UDP_HEADER_LENGTH || ipTotalLen > length) {
            return null;
        }
        int protocol = packet[9] & 0xFF;
        if (protocol != IP_PROTOCOL_UDP) {
            return null;
        }

        byte[] srcIp = Arrays.copyOfRange(packet, 12, 16);
        byte[] dstIp = Arrays.copyOfRange(packet, 16, 20);

        int srcPort = readUInt16(packet, ihl);
        int dstPort = readUInt16(packet, ihl + 2);
        int udpLength = readUInt16(packet, ihl + 4);
        if (udpLength < UDP_HEADER_LENGTH || ihl + udpLength > ipTotalLen) {
            return null;
        }

        int payloadLen = udpLength - UDP_HEADER_LENGTH;
        byte[] payload = Arrays.copyOfRange(packet, ihl + UDP_HEADER_LENGTH, ihl + UDP_HEADER_LENGTH + payloadLen);
        return new UdpPacket(srcIp, dstIp, srcPort, dstPort, payload);
    }

    /**
     * Wraps a DNS response payload inside a valid IPv4 + UDP packet with swapped endpoints
     * and RFC-compliant IPv4 header + UDP pseudo-header checksums.
     */
    @Nullable
    public static byte[] buildIpv4UdpResponse(
            @NonNull UdpPacket request,
            @NonNull byte[] dnsPayload,
            int dnsPayloadLength
    ) {
        if (dnsPayloadLength <= 0 || dnsPayloadLength > dnsPayload.length) {
            return null;
        }
        int udpLength = UDP_HEADER_LENGTH + dnsPayloadLength;
        int ipTotalLength = IPV4_MIN_HEADER_LENGTH + udpLength;
        if (ipTotalLength > 65535) {
            return null;
        }

        byte[] out = new byte[ipTotalLength];
        // IPv4 Header (20 bytes)
        out[0] = 0x45; // Version 4, IHL 5 (20 bytes)
        out[1] = 0x00; // DSCP/ECN
        writeUInt16(out, 2, ipTotalLength);
        writeUInt16(out, 4, (dnsPayload[0] & 0xFF) << 8 | (dnsPayloadLength > 1 ? (dnsPayload[1] & 0xFF) : 0));
        writeUInt16(out, 6, 0x4000); // Don't Fragment
        out[8] = 64; // TTL
        out[9] = IP_PROTOCOL_UDP;
        // Checksum [10..11] filled below
        System.arraycopy(request.dstIp, 0, out, 12, 4); // Response src = original dst (10.66.66.1)
        System.arraycopy(request.srcIp, 0, out, 16, 4); // Response dst = original src (10.66.66.2)

        int ipChecksum = computeChecksum(out, 0, IPV4_MIN_HEADER_LENGTH);
        writeUInt16(out, 10, ipChecksum);

        // UDP Header (8 bytes)
        int udpOffset = IPV4_MIN_HEADER_LENGTH;
        writeUInt16(out, udpOffset, request.dstPort);     // Response src port = 53
        writeUInt16(out, udpOffset + 2, request.srcPort); // Response dst port = client ephemeral port
        writeUInt16(out, udpOffset + 4, udpLength);
        writeUInt16(out, udpOffset + 6, 0);               // Checksum filled below

        System.arraycopy(dnsPayload, 0, out, udpOffset + UDP_HEADER_LENGTH, dnsPayloadLength);

        int udpChecksum = computeUdpChecksum(out, udpOffset, udpLength);
        writeUInt16(out, udpOffset + 6, udpChecksum);

        return out;
    }

    // -------------------------------------------------------------------------
    // RFC 1035 DNS Query Parsing (Defensive Bounds & Pointer Loop Guard)
    // -------------------------------------------------------------------------

    @Nullable
    public static DnsQuery parseDnsQuery(@Nullable byte[] dns, int length) {
        if (dns == null || length < DNS_HEADER_LENGTH + 5 || length > dns.length) {
            return null;
        }
        int txId = readUInt16(dns, 0);
        int flags = readUInt16(dns, 2);
        // QR bit must be 0 (query).
        if ((flags & 0x8000) != 0) {
            return null;
        }
        int qdCount = readUInt16(dns, 4);
        if (qdCount < 1) {
            return null;
        }

        StringBuilder name = new StringBuilder(64);
        int pos = DNS_HEADER_LENGTH;
        int questionNameEnd = -1;
        int jumps = 0;
        int[] visitedJumpOffsets = new int[MAX_POINTER_JUMPS];

        while (true) {
            if (pos < 0 || pos >= length) {
                return null;
            }
            int labelLen = dns[pos] & 0xFF;
            if (labelLen == 0) {
                if (questionNameEnd == -1) {
                    questionNameEnd = pos + 1;
                }
                break;
            }

            int typeBits = labelLen & 0xC0;
            if (typeBits == 0xC0) {
                // RFC 1035 compression pointer
                if (pos + 1 >= length) {
                    return null;
                }
                int pointer = ((labelLen & 0x3F) << 8) | (dns[pos + 1] & 0xFF);
                if (pointer < DNS_HEADER_LENGTH || pointer >= length || pointer == pos) {
                    return null;
                }
                if (jumps >= MAX_POINTER_JUMPS) {
                    return null;
                }
                for (int i = 0; i < jumps; i++) {
                    if (visitedJumpOffsets[i] == pointer) {
                        return null; // Cycle detected
                    }
                }
                visitedJumpOffsets[jumps++] = pointer;
                if (questionNameEnd == -1) {
                    questionNameEnd = pos + 2;
                }
                pos = pointer;
                continue;
            }

            if (typeBits != 0) {
                // Invalid label type bits (0x40 or 0x80).
                return null;
            }

            if (labelLen > 63 || pos + 1 + labelLen > length) {
                return null;
            }
            if (name.length() > 0) {
                name.append('.');
            }
            if (name.length() + labelLen > MAX_DOMAIN_NAME_LENGTH) {
                return null;
            }
            for (int i = 0; i < labelLen; i++) {
                int ch = dns[pos + 1 + i] & 0xFF;
                if (ch >= 'A' && ch <= 'Z') {
                    ch = ch + ('a' - 'A');
                }
                name.append((char) ch);
            }
            pos += 1 + labelLen;
        }

        if (name.length() == 0 || questionNameEnd < DNS_HEADER_LENGTH + 1 || questionNameEnd + 4 > length) {
            return null;
        }

        int qtype = readUInt16(dns, questionNameEnd);
        int qclass = readUInt16(dns, questionNameEnd + 2);
        return new DnsQuery(txId, flags, name.toString(), qtype, qclass, questionNameEnd + 4);
    }

    // -------------------------------------------------------------------------
    // NXDOMAIN & SafeSearch DNS Response Synthesis
    // -------------------------------------------------------------------------

    /**
     * Synthesizes a clean RFC 1035 {@code NXDOMAIN} response copying the query transaction ID,
     * recursion-desired flag, and exact Question section.
     */
    @Nullable
    public static byte[] buildNxdomainResponse(@NonNull byte[] queryPacket, @NonNull DnsQuery query) {
        if (query.questionEndOffset < DNS_HEADER_LENGTH || query.questionEndOffset > queryPacket.length) {
            return null;
        }
        int outLen = query.questionEndOffset;
        byte[] out = new byte[outLen];

        writeUInt16(out, 0, query.transactionId);
        // QR=1 (0x8000), preserve RD (0x0100), RA=1 (0x0080), RCODE=NXDOMAIN (3)
        int respFlags = 0x8080 | (query.flags & 0x0100) | RCODE_NXDOMAIN;
        writeUInt16(out, 2, respFlags);
        writeUInt16(out, 4, 1); // QDCOUNT
        writeUInt16(out, 6, 0); // ANCOUNT
        writeUInt16(out, 8, 0); // NSCOUNT
        writeUInt16(out, 10, 0); // ARCOUNT

        System.arraycopy(queryPacket, DNS_HEADER_LENGTH, out, DNS_HEADER_LENGTH, outLen - DNS_HEADER_LENGTH);
        return out;
    }

    /**
     * Synthesizes a SafeSearch / Restricted Mode DNS answer pointing to the provider's official VIP.
     *
     * <ul>
     *   <li>For {@code QTYPE A}: returns the provider's official SafeSearch IPv4 address.</li>
     *   <li>For {@code QTYPE AAAA}: returns the provider's IPv6 SafeSearch address when defined,
     *       or an empty {@code NOERROR} NODATA response so the client cleanly uses IPv4 SafeSearch.</li>
     *   <li>For {@code QTYPE HTTPS/SVCB}: returns {@code NOERROR} NODATA so HTTPS RR IP hints
     *       cannot bypass SafeSearch VIP routing.</li>
     *   <li>For other query types (e.g. TXT/MX): returns {@code null} to allow normal forwarding.</li>
     * </ul>
     */
    @Nullable
    public static byte[] buildSafeSearchResponse(
            @NonNull byte[] queryPacket,
            @NonNull DnsQuery query,
            @NonNull SafeSearchTarget target
    ) {
        if (query.qclass != QCLASS_IN
                || query.questionEndOffset < DNS_HEADER_LENGTH
                || query.questionEndOffset > queryPacket.length) {
            return null;
        }

        if (query.qtype == QTYPE_A) {
            return buildIpAnswerResponse(queryPacket, query, QTYPE_A, target.ipv4);
        }
        if (query.qtype == QTYPE_AAAA) {
            if (target.ipv6 != null) {
                return buildIpAnswerResponse(queryPacket, query, QTYPE_AAAA, target.ipv6);
            }
            return buildNoDataResponse(queryPacket, query);
        }
        if (query.qtype == QTYPE_HTTPS || query.qtype == QTYPE_SVCB) {
            return buildNoDataResponse(queryPacket, query);
        }
        return null;
    }

    private static byte[] buildIpAnswerResponse(
            @NonNull byte[] queryPacket,
            @NonNull DnsQuery query,
            int recordType,
            @NonNull byte[] ipBytes
    ) {
        int questionLen = query.questionEndOffset - DNS_HEADER_LENGTH;
        // Answer RR: 2 (ptr 0xC00C) + 2 (TYPE) + 2 (CLASS) + 4 (TTL) + 2 (RDLENGTH) + ipBytes.length
        int answerLen = 12 + ipBytes.length;
        byte[] out = new byte[DNS_HEADER_LENGTH + questionLen + answerLen];

        writeUInt16(out, 0, query.transactionId);
        int respFlags = 0x8080 | (query.flags & 0x0100) | RCODE_NOERROR;
        writeUInt16(out, 2, respFlags);
        writeUInt16(out, 4, 1); // QDCOUNT
        writeUInt16(out, 6, 1); // ANCOUNT
        writeUInt16(out, 8, 0); // NSCOUNT
        writeUInt16(out, 10, 0); // ARCOUNT

        System.arraycopy(queryPacket, DNS_HEADER_LENGTH, out, DNS_HEADER_LENGTH, questionLen);

        int ans = DNS_HEADER_LENGTH + questionLen;
        out[ans] = (byte) 0xC0;
        out[ans + 1] = (byte) 0x0C; // Compression pointer to offset 12 (QNAME)
        writeUInt16(out, ans + 2, recordType);
        writeUInt16(out, ans + 4, QCLASS_IN);
        writeUInt32(out, ans + 6, SAFESEARCH_TTL_SECONDS);
        writeUInt16(out, ans + 10, ipBytes.length);
        System.arraycopy(ipBytes, 0, out, ans + 12, ipBytes.length);

        return out;
    }

    private static byte[] buildNoDataResponse(@NonNull byte[] queryPacket, @NonNull DnsQuery query) {
        int outLen = query.questionEndOffset;
        byte[] out = new byte[outLen];
        writeUInt16(out, 0, query.transactionId);
        int respFlags = 0x8080 | (query.flags & 0x0100) | RCODE_NOERROR;
        writeUInt16(out, 2, respFlags);
        writeUInt16(out, 4, 1);
        writeUInt16(out, 6, 0);
        writeUInt16(out, 8, 0);
        writeUInt16(out, 10, 0);
        System.arraycopy(queryPacket, DNS_HEADER_LENGTH, out, DNS_HEADER_LENGTH, outLen - DNS_HEADER_LENGTH);
        return out;
    }

    // -------------------------------------------------------------------------
    // SafeSearch Target Matching (Google, Bing, YouTube)
    // -------------------------------------------------------------------------

    @Nullable
    public static SafeSearchTarget matchSafeSearchTarget(@Nullable String rawHost) {
        if (rawHost == null || rawHost.isEmpty()) {
            return null;
        }
        String host = rawHost.trim().toLowerCase(Locale.ROOT);
        while (host.endsWith(".")) {
            host = host.substring(0, host.length() - 1);
        }
        if (host.isEmpty()) {
            return null;
        }

        if (isGoogleSearchHost(host)) {
            return new SafeSearchTarget("google", GOOGLE_SAFESEARCH_IPV4, GOOGLE_SAFESEARCH_IPV6);
        }
        if (BING_HOSTS.contains(host)) {
            return new SafeSearchTarget("bing", BING_STRICT_IPV4, null);
        }
        if (YOUTUBE_HOSTS.contains(host)) {
            return new SafeSearchTarget("youtube", GOOGLE_SAFESEARCH_IPV4, GOOGLE_SAFESEARCH_IPV6);
        }
        return null;
    }

    /**
     * Matches {@code google.<tld>} and {@code www.google.<tld>} (including regional ccTLDs such as
     * {@code google.co.uk}, {@code google.de}, {@code google.ir}, {@code google.com.tr}) while
     * intentionally excluding non-search subdomains like {@code mail.google.com}, {@code play.google.com},
     * {@code accounts.google.com}, and {@code maps.google.com}.
     */
    public static boolean isGoogleSearchHost(@NonNull String host) {
        String candidate = host.startsWith("www.") ? host.substring(4) : host;
        if (!candidate.startsWith("google.")) {
            return false;
        }
        String suffix = candidate.substring("google.".length());
        if (suffix.isEmpty()) {
            return false;
        }
        if ("com".equals(suffix)) {
            return true;
        }
        // Single 2-letter ccTLD (e.g. google.de, google.ir, google.fr, google.ca)
        if (suffix.length() == 2 && isAsciiLowerLetters(suffix)) {
            return true;
        }
        // Compound regional ccTLD (e.g. google.co.uk, google.co.jp, google.com.tr, google.com.au)
        if (suffix.startsWith("co.") && suffix.length() == 5 && isAsciiLowerLetters(suffix.substring(3))) {
            return true;
        }
        return suffix.startsWith("com.") && suffix.length() == 6 && isAsciiLowerLetters(suffix.substring(4));
    }

    private static boolean isAsciiLowerLetters(String s) {
        for (int i = 0; i < s.length(); i++) {
            char c = s.charAt(i);
            if (c < 'a' || c > 'z') {
                return false;
            }
        }
        return true;
    }

    // -------------------------------------------------------------------------
    // Binary & Checksum Helpers
    // -------------------------------------------------------------------------

    private static int readUInt16(byte[] buf, int offset) {
        return ((buf[offset] & 0xFF) << 8) | (buf[offset + 1] & 0xFF);
    }

    private static void writeUInt16(byte[] buf, int offset, int value) {
        buf[offset] = (byte) ((value >>> 8) & 0xFF);
        buf[offset + 1] = (byte) (value & 0xFF);
    }

    private static void writeUInt32(byte[] buf, int offset, int value) {
        buf[offset] = (byte) ((value >>> 24) & 0xFF);
        buf[offset + 1] = (byte) ((value >>> 16) & 0xFF);
        buf[offset + 2] = (byte) ((value >>> 8) & 0xFF);
        buf[offset + 3] = (byte) (value & 0xFF);
    }

    public static int computeChecksum(byte[] buf, int offset, int length) {
        long sum = 0;
        int i = offset;
        int end = offset + length;
        while (i + 1 < end) {
            sum += ((buf[i] & 0xFF) << 8) | (buf[i + 1] & 0xFF);
            i += 2;
        }
        if (i < end) {
            sum += (buf[i] & 0xFF) << 8;
        }
        while ((sum >>> 16) != 0) {
            sum = (sum & 0xFFFF) + (sum >>> 16);
        }
        return (int) (~sum & 0xFFFF);
    }

    private static int computeUdpChecksum(byte[] ipPacket, int udpOffset, int udpLength) {
        long sum = 0;
        // IPv4 pseudo-header: srcIp (4), dstIp (4), zero + protocol (2), udpLength (2)
        for (int i = 12; i < 20; i += 2) {
            sum += ((ipPacket[i] & 0xFF) << 8) | (ipPacket[i + 1] & 0xFF);
        }
        sum += IP_PROTOCOL_UDP;
        sum += udpLength;

        int i = udpOffset;
        int end = udpOffset + udpLength;
        while (i + 1 < end) {
            sum += ((ipPacket[i] & 0xFF) << 8) | (ipPacket[i + 1] & 0xFF);
            i += 2;
        }
        if (i < end) {
            sum += (ipPacket[i] & 0xFF) << 8;
        }
        while ((sum >>> 16) != 0) {
            sum = (sum & 0xFFFF) + (sum >>> 16);
        }
        int checksum = (int) (~sum & 0xFFFF);
        return checksum == 0 ? 0xFFFF : checksum;
    }
}
