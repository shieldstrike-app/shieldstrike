package io.github.shieldstrike.app.service;

import static org.junit.Assert.assertArrayEquals;
import static org.junit.Assert.assertEquals;
import static org.junit.Assert.assertFalse;
import static org.junit.Assert.assertNotNull;
import static org.junit.Assert.assertNull;
import static org.junit.Assert.assertTrue;

import org.junit.Test;

import java.io.ByteArrayOutputStream;
import java.nio.charset.StandardCharsets;

/**
 * Pure-JVM unit tests for {@link DnsPacketHandler} covering RFC 1035 query parsing,
 * malformed/truncated/looping packet defense, NXDOMAIN synthesis, SafeSearch VIP
 * matching/responses (Google, Bing, YouTube), and IPv4/UDP envelope checksums.
 */
public class DnsPacketHandlerTest {

    @Test
    public void parsesStandardMultiLabelDnsQueryAndNormalizesCase() {
        byte[] queryBytes = buildSimpleDnsQuery(0x4B21, "Sub.Example.COM", DnsPacketHandler.QTYPE_A);
        DnsPacketHandler.DnsQuery parsed = DnsPacketHandler.parseDnsQuery(queryBytes, queryBytes.length);

        assertNotNull(parsed);
        assertEquals(0x4B21, parsed.transactionId);
        assertEquals("sub.example.com", parsed.qname);
        assertEquals(DnsPacketHandler.QTYPE_A, parsed.qtype);
        assertEquals(DnsPacketHandler.QCLASS_IN, parsed.qclass);
        assertEquals(queryBytes.length, parsed.questionEndOffset);
    }

    @Test
    public void parsesValidCompressionPointerInQuestion() {
        // Place "example.com" starting at offset 20, and have QNAME at offset 12 be "www" + pointer to offset 20.
        ByteArrayOutputStream buf = new ByteArrayOutputStream();
        // Header (12 bytes)
        writeUInt16(buf, 0x1234);
        writeUInt16(buf, 0x0100); // Standard query, RD=1
        writeUInt16(buf, 1);      // QDCOUNT=1
        writeUInt16(buf, 0);
        writeUInt16(buf, 0);
        writeUInt16(buf, 0);
        // Offset 12..15: label "www"
        buf.write(3);
        buf.write('w');
        buf.write('w');
        buf.write('w');
        // Offset 16..17: pointer to offset 22 (after QTYPE+QCLASS)
        buf.write(0xC0);
        buf.write(22);
        // Offset 18..21: QTYPE=A, QCLASS=IN
        writeUInt16(buf, DnsPacketHandler.QTYPE_A);
        writeUInt16(buf, DnsPacketHandler.QCLASS_IN);
        // Offset 22..34: "example.com\0"
        writeLabels(buf, "example.com");

        byte[] raw = buf.toByteArray();
        DnsPacketHandler.DnsQuery parsed = DnsPacketHandler.parseDnsQuery(raw, raw.length);
        assertNotNull(parsed);
        assertEquals("www.example.com", parsed.qname);
        assertEquals(22, parsed.questionEndOffset);
    }

    @Test
    public void safelyRejectsMalformedTruncatedAndLoopingDnsPackets() {
        // Null / empty / too short
        assertNull(DnsPacketHandler.parseDnsQuery(null, 0));
        assertNull(DnsPacketHandler.parseDnsQuery(new byte[10], 10));

        // Response packet (QR=1) must not be treated as a query
        byte[] responseFlagPacket = buildSimpleDnsQuery(0x1111, "example.com", DnsPacketHandler.QTYPE_A);
        responseFlagPacket[2] = (byte) 0x81;
        assertNull(DnsPacketHandler.parseDnsQuery(responseFlagPacket, responseFlagPacket.length));

        // Zero QDCOUNT
        byte[] zeroQd = buildSimpleDnsQuery(0x1111, "example.com", DnsPacketHandler.QTYPE_A);
        zeroQd[5] = 0;
        assertNull(DnsPacketHandler.parseDnsQuery(zeroQd, zeroQd.length));

        // Truncated inside label payload
        byte[] valid = buildSimpleDnsQuery(0x2222, "longdomain.example.com", DnsPacketHandler.QTYPE_A);
        assertNull(DnsPacketHandler.parseDnsQuery(valid, 18));

        // Truncated before QTYPE/QCLASS finishes
        assertNull(DnsPacketHandler.parseDnsQuery(valid, valid.length - 2));

        // Self-referencing compression pointer cycle at offset 12 -> 0xC0 0x0C
        byte[] selfLoop = new byte[20];
        selfLoop[5] = 1; // QDCOUNT=1
        selfLoop[12] = (byte) 0xC0;
        selfLoop[13] = 0x0C;
        assertNull(DnsPacketHandler.parseDnsQuery(selfLoop, selfLoop.length));

        // Two-node mutual compression pointer cycle: 12 -> 14 and 14 -> 12
        byte[] mutualLoop = new byte[24];
        mutualLoop[5] = 1;
        mutualLoop[12] = (byte) 0xC0;
        mutualLoop[13] = 14;
        mutualLoop[14] = (byte) 0xC0;
        mutualLoop[15] = 12;
        assertNull(DnsPacketHandler.parseDnsQuery(mutualLoop, mutualLoop.length));

        // Compression pointer pointing into DNS header (< 12) or out of bounds
        byte[] headerPtr = new byte[20];
        headerPtr[5] = 1;
        headerPtr[12] = (byte) 0xC0;
        headerPtr[13] = 0x04;
        assertNull(DnsPacketHandler.parseDnsQuery(headerPtr, headerPtr.length));

        byte[] oobPtr = new byte[20];
        oobPtr[5] = 1;
        oobPtr[12] = (byte) 0xC0;
        oobPtr[13] = 0x7F;
        assertNull(DnsPacketHandler.parseDnsQuery(oobPtr, oobPtr.length));

        // Reserved label bits (0x40)
        byte[] badLabelBits = new byte[24];
        badLabelBits[5] = 1;
        badLabelBits[12] = 0x45;
        assertNull(DnsPacketHandler.parseDnsQuery(badLabelBits, badLabelBits.length));

        // Malformed IPv4 packets
        assertNull(DnsPacketHandler.parseIpv4UdpPacket(new byte[12], 12));
        byte[] nonIpv4 = new byte[40];
        nonIpv4[0] = 0x60; // IPv6 version
        assertNull(DnsPacketHandler.parseIpv4UdpPacket(nonIpv4, nonIpv4.length));
    }

    @Test
    public void buildsValidNxdomainResponseAndIpv4UdpEnvelope() {
        byte[] dnsQuery = buildSimpleDnsQuery(0xBEEF, "blocked.example.com", DnsPacketHandler.QTYPE_A);
        DnsPacketHandler.DnsQuery parsed = DnsPacketHandler.parseDnsQuery(dnsQuery, dnsQuery.length);
        assertNotNull(parsed);

        byte[] nxdomain = DnsPacketHandler.buildNxdomainResponse(dnsQuery, parsed);
        assertNotNull(nxdomain);
        assertEquals(dnsQuery.length, nxdomain.length);

        // Transaction ID preserved
        assertEquals(0xBE, nxdomain[0] & 0xFF);
        assertEquals(0xEF, nxdomain[1] & 0xFF);
        // QR=1, RD=1, RA=1, RCODE=3 (NXDOMAIN) -> 0x8183
        assertEquals(0x81, nxdomain[2] & 0xFF);
        assertEquals(0x83, nxdomain[3] & 0xFF);
        // QDCOUNT=1, ANCOUNT=0
        assertEquals(1, ((nxdomain[4] & 0xFF) << 8) | (nxdomain[5] & 0xFF));
        assertEquals(0, ((nxdomain[6] & 0xFF) << 8) | (nxdomain[7] & 0xFF));

        // Wrap in IPv4/UDP and parse back to validate swapped endpoints and valid IP checksum.
        DnsPacketHandler.UdpPacket req = new DnsPacketHandler.UdpPacket(
                new byte[]{10, 66, 66, 2},
                new byte[]{10, 66, 66, 1},
                51234,
                53,
                dnsQuery
        );
        byte[] rawResp = DnsPacketHandler.buildIpv4UdpResponse(req, nxdomain, nxdomain.length);
        assertNotNull(rawResp);
        // RFC 791 header checksum verification: computing checksum across header with checksum field yields 0.
        assertEquals(0, DnsPacketHandler.computeChecksum(rawResp, 0, 20));

        DnsPacketHandler.UdpPacket parsedResp = DnsPacketHandler.parseIpv4UdpPacket(rawResp, rawResp.length);
        assertNotNull(parsedResp);
        assertArrayEquals(new byte[]{10, 66, 66, 1}, parsedResp.srcIp);
        assertArrayEquals(new byte[]{10, 66, 66, 2}, parsedResp.dstIp);
        assertEquals(53, parsedResp.srcPort);
        assertEquals(51234, parsedResp.dstPort);
        assertArrayEquals(nxdomain, parsedResp.payload);
    }

    @Test
    public void matchesOfficialSafeSearchTargetsWithoutBreakingNonSearchSubdomains() {
        // Google Search (global + regional ccTLDs)
        assertEquals("google", DnsPacketHandler.matchSafeSearchTarget("google.com").provider);
        assertEquals("google", DnsPacketHandler.matchSafeSearchTarget("WWW.GOOGLE.COM.").provider);
        assertEquals("google", DnsPacketHandler.matchSafeSearchTarget("google.ir").provider);
        assertEquals("google", DnsPacketHandler.matchSafeSearchTarget("www.google.co.uk").provider);
        assertEquals("google", DnsPacketHandler.matchSafeSearchTarget("google.com.tr").provider);

        // Non-search Google services must NOT be rewritten
        assertNull(DnsPacketHandler.matchSafeSearchTarget("mail.google.com"));
        assertNull(DnsPacketHandler.matchSafeSearchTarget("accounts.google.com"));
        assertNull(DnsPacketHandler.matchSafeSearchTarget("play.google.com"));
        assertNull(DnsPacketHandler.matchSafeSearchTarget("maps.google.com"));
        assertNull(DnsPacketHandler.matchSafeSearchTarget("firebase.google.com"));

        // Bing
        assertEquals("bing", DnsPacketHandler.matchSafeSearchTarget("bing.com").provider);
        assertEquals("bing", DnsPacketHandler.matchSafeSearchTarget("www.bing.com").provider);
        assertEquals("bing", DnsPacketHandler.matchSafeSearchTarget("m.bing.com").provider);

        // YouTube
        assertEquals("youtube", DnsPacketHandler.matchSafeSearchTarget("youtube.com").provider);
        assertEquals("youtube", DnsPacketHandler.matchSafeSearchTarget("www.youtube.com").provider);
        assertEquals("youtube", DnsPacketHandler.matchSafeSearchTarget("m.youtube.com").provider);
        assertEquals("youtube", DnsPacketHandler.matchSafeSearchTarget("youtubei.googleapis.com").provider);
        assertEquals("youtube", DnsPacketHandler.matchSafeSearchTarget("www.youtube-nocookie.com").provider);

        // Unrelated domains
        assertNull(DnsPacketHandler.matchSafeSearchTarget("wikipedia.org"));
        assertFalse(DnsPacketHandler.isGoogleSearchHost("evilgoogle.com"));
    }

    @Test
    public void synthesizesSafeSearchAAndAaaaAndNoDataResponsesCorrectly() {
        // Google A -> 216.239.38.120
        byte[] gQueryA = buildSimpleDnsQuery(0xCAFE, "www.google.com", DnsPacketHandler.QTYPE_A);
        DnsPacketHandler.DnsQuery parsedA = DnsPacketHandler.parseDnsQuery(gQueryA, gQueryA.length);
        DnsPacketHandler.SafeSearchTarget gTarget = DnsPacketHandler.matchSafeSearchTarget(parsedA.qname);
        assertNotNull(gTarget);

        byte[] respA = DnsPacketHandler.buildSafeSearchResponse(gQueryA, parsedA, gTarget);
        assertNotNull(respA);
        assertEquals(1, ((respA[6] & 0xFF) << 8) | (respA[7] & 0xFF)); // ANCOUNT=1
        assertEquals(DnsPacketHandler.RCODE_NOERROR, respA[3] & 0x0F);
        // Trailing 4 bytes are 216.239.38.120
        assertEquals(216, respA[respA.length - 4] & 0xFF);
        assertEquals(239, respA[respA.length - 3] & 0xFF);
        assertEquals(38, respA[respA.length - 2] & 0xFF);
        assertEquals(120, respA[respA.length - 1] & 0xFF);

        // Bing AAAA -> NOERROR with ANCOUNT=0 (forces clean fallback to IPv4 strict.bing.com VIP)
        byte[] bQueryAaaa = buildSimpleDnsQuery(0x1020, "www.bing.com", DnsPacketHandler.QTYPE_AAAA);
        DnsPacketHandler.DnsQuery parsedBing = DnsPacketHandler.parseDnsQuery(bQueryAaaa, bQueryAaaa.length);
        DnsPacketHandler.SafeSearchTarget bTarget = DnsPacketHandler.matchSafeSearchTarget(parsedBing.qname);
        assertNotNull(bTarget);

        byte[] respBingAaaa = DnsPacketHandler.buildSafeSearchResponse(bQueryAaaa, parsedBing, bTarget);
        assertNotNull(respBingAaaa);
        assertEquals(0, ((respBingAaaa[6] & 0xFF) << 8) | (respBingAaaa[7] & 0xFF));
        assertEquals(DnsPacketHandler.RCODE_NOERROR, respBingAaaa[3] & 0x0F);

        // YouTube HTTPS (TYPE 65) -> NOERROR NODATA so SVCB hints cannot bypass SafeSearch
        byte[] ytHttps = buildSimpleDnsQuery(0x3040, "m.youtube.com", DnsPacketHandler.QTYPE_HTTPS);
        DnsPacketHandler.DnsQuery parsedYt = DnsPacketHandler.parseDnsQuery(ytHttps, ytHttps.length);
        DnsPacketHandler.SafeSearchTarget ytTarget = DnsPacketHandler.matchSafeSearchTarget(parsedYt.qname);
        assertNotNull(ytTarget);

        byte[] respYtHttps = DnsPacketHandler.buildSafeSearchResponse(ytHttps, parsedYt, ytTarget);
        assertNotNull(respYtHttps);
        assertEquals(0, ((respYtHttps[6] & 0xFF) << 8) | (respYtHttps[7] & 0xFF));
        assertEquals(DnsPacketHandler.RCODE_NOERROR, respYtHttps[3] & 0x0F);
    }

    private static byte[] buildSimpleDnsQuery(int txId, String domain, int qtype) {
        ByteArrayOutputStream out = new ByteArrayOutputStream();
        writeUInt16(out, txId);
        writeUInt16(out, 0x0100); // Standard recursive query
        writeUInt16(out, 1);      // QDCOUNT=1
        writeUInt16(out, 0);
        writeUInt16(out, 0);
        writeUInt16(out, 0);
        writeLabels(out, domain);
        writeUInt16(out, qtype);
        writeUInt16(out, DnsPacketHandler.QCLASS_IN);
        return out.toByteArray();
    }

    private static void writeLabels(ByteArrayOutputStream out, String domain) {
        String[] labels = domain.split("\\.");
        for (String label : labels) {
            byte[] bytes = label.getBytes(StandardCharsets.US_ASCII);
            out.write(bytes.length);
            out.write(bytes, 0, bytes.length);
        }
        out.write(0);
    }

    private static void writeUInt16(ByteArrayOutputStream out, int value) {
        out.write((value >>> 8) & 0xFF);
        out.write(value & 0xFF);
    }
}
