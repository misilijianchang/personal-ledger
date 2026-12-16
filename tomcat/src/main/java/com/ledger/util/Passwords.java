package com.ledger.util;

import java.io.UnsupportedEncodingException;
import java.security.MessageDigest;
import java.security.SecureRandom;

/** 密码哈希（scrypt）、校验与随机令牌。 */
public final class Passwords {
    private static final SecureRandom RNG = new SecureRandom();
    private static final int KDF_N = 16384;
    private static final int KDF_R = 8;
    private static final int KDF_P = 1;
    private static final int KEY_LEN = 64;

    private Passwords() {}

    public static final class Hashed {
        public final String algo;
        public final String salt;
        public final String hash;

        public Hashed(String algo, String salt, String hash) {
            this.algo = algo;
            this.salt = salt;
            this.hash = hash;
        }
    }

    public static Hashed hashPassword(String plain) {
        byte[] saltBytes = new byte[16];
        RNG.nextBytes(saltBytes);
        String salt = hex(saltBytes);
        try {
            byte[] out = Scrypt.scrypt(plain.getBytes("UTF-8"), salt.getBytes("UTF-8"), KDF_N, KDF_R, KDF_P, KEY_LEN);
            return new Hashed("scrypt", salt, hex(out));
        } catch (UnsupportedEncodingException e) {
            throw new RuntimeException(e);
        }
    }

    public static boolean verifyPassword(String plain, String salt, String hashHex) {
        if (plain == null || salt == null || salt.isEmpty() || hashHex == null || hashHex.isEmpty()) return false;
        try {
            byte[] calc = Scrypt.scrypt(plain.getBytes("UTF-8"), salt.getBytes("UTF-8"), KDF_N, KDF_R, KDF_P, KEY_LEN);
            byte[] expected = unhex(hashHex);
            if (expected == null || calc.length != expected.length) return false;
            return MessageDigest.isEqual(calc, expected);
        } catch (Exception e) {
            return false;
        }
    }

    /** 32 字节随机数 → 64 位十六进制会话令牌 */
    public static String newToken() {
        byte[] b = new byte[32];
        RNG.nextBytes(b);
        return hex(b);
    }

    public static String randomId8() {
        byte[] b = new byte[8];
        RNG.nextBytes(b);
        return hex(b);
    }

    public static String hex(byte[] bytes) {
        char[] digits = "0123456789abcdef".toCharArray();
        char[] out = new char[bytes.length * 2];
        for (int i = 0; i < bytes.length; i++) {
            int v = bytes[i] & 0xff;
            out[i * 2] = digits[v >>> 4];
            out[i * 2 + 1] = digits[v & 0x0f];
        }
        return new String(out);
    }

    public static byte[] unhex(String s) {
        if (s == null || (s.length() & 1) != 0) return null;
        byte[] out = new byte[s.length() / 2];
        for (int i = 0; i < out.length; i++) {
            int hi = Character.digit(s.charAt(i * 2), 16);
            int lo = Character.digit(s.charAt(i * 2 + 1), 16);
            if (hi < 0 || lo < 0) return null;
            out[i] = (byte) ((hi << 4) | lo);
        }
        return out;
    }
}
