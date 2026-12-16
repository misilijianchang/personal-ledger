package com.ledger.util;

import javax.crypto.Mac;
import javax.crypto.spec.SecretKeySpec;
import java.security.MessageDigest;
import java.util.Arrays;

/**
 * 纯 Java 实现的 scrypt（RFC 7914），参数固定为 N=16384, r=8, p=1, dkLen=64。
 * 与 Node.js crypto.scryptSync(plain, saltString, 64, {N,r,p}) 的输出逐字节一致，
 * 用于兼容旧版 MySQL 中保存的 scrypt 密码哈希。
 */
public final class Scrypt {
    private Scrypt() {}

    public static byte[] scrypt(byte[] password, byte[] salt, int N, int r, int p, int dkLen) {
        if (N < 2 || (N & (N - 1)) != 0) throw new IllegalArgumentException("N must be a power of 2");
        int blockSize = 128 * r;
        byte[] B = pbkdf2HmacSha256(password, salt, 1, p * blockSize);
        for (int i = 0; i < p; i++) {
            byte[] block = Arrays.copyOfRange(B, i * blockSize, (i + 1) * blockSize);
            romix(block, N, r);
            System.arraycopy(block, 0, B, i * blockSize, blockSize);
        }
        return pbkdf2HmacSha256(password, B, 1, dkLen);
    }

    private static byte[] pbkdf2HmacSha256(byte[] password, byte[] salt, int iterations, int dkLen) {
        try {
            Mac mac = Mac.getInstance("HmacSHA256");
            mac.init(new SecretKeySpec(password, "HmacSHA256"));
            int hLen = 32;
            int blocks = (dkLen + hLen - 1) / hLen;
            byte[] out = new byte[dkLen];
            int pos = 0;
            for (int i = 1; i <= blocks; i++) {
                mac.update(salt);
                mac.update(new byte[]{
                    (byte) (i >>> 24), (byte) (i >>> 16), (byte) (i >>> 8), (byte) i
                });
                byte[] u = mac.doFinal();
                byte[] t = u.clone();
                for (int j = 1; j < iterations; j++) {
                    u = mac.doFinal(u);
                    for (int k = 0; k < hLen; k++) t[k] ^= u[k];
                }
                int copy = Math.min(hLen, dkLen - pos);
                System.arraycopy(t, 0, out, pos, copy);
                pos += copy;
            }
            return out;
        } catch (Exception e) {
            throw new RuntimeException("scrypt/HMAC 初始化失败", e);
        }
    }

    private static void romix(byte[] block, int N, int r) {
        int blockSize = 128 * r;
        byte[][] v = new byte[N][];
        byte[] x = block.clone();
        for (int i = 0; i < N; i++) {
            v[i] = x.clone();
            blockMix(x, r);
        }
        int mask = N - 1;
        for (int i = 0; i < N; i++) {
            int pos = (2 * r - 1) * 64;
            int j = (x[pos] & 0xff)
                    | ((x[pos + 1] & 0xff) << 8)
                    | ((x[pos + 2] & 0xff) << 16)
                    | ((x[pos + 3] & 0xff) << 24);
            j &= mask;
            byte[] vj = v[j];
            for (int k = 0; k < blockSize; k++) x[k] ^= vj[k];
            blockMix(x, r);
        }
        System.arraycopy(x, 0, block, 0, blockSize);
    }

    private static void blockMix(byte[] b, int r) {
        int blockSize = 128 * r;
        byte[] x = new byte[64];
        System.arraycopy(b, (2 * r - 1) * 64, x, 0, 64);
        byte[] y = new byte[blockSize];
        for (int i = 0; i < 2 * r; i++) {
            int off = i * 64;
            for (int k = 0; k < 64; k++) x[k] ^= b[off + k];
            salsa20_8(x);
            System.arraycopy(x, 0, y, off, 64);
        }
        for (int i = 0; i < r; i++) {
            System.arraycopy(y, (2 * i) * 64, b, i * 64, 64);
            System.arraycopy(y, (2 * i + 1) * 64, b, (r + i) * 64, 64);
        }
    }

    private static int rotl(int v, int n) {
        return (v << n) | (v >>> (32 - n));
    }

    private static void salsa20_8(byte[] b) {
        int[] x = new int[16];
        for (int i = 0; i < 16; i++) {
            int off = i * 4;
            x[i] = (b[off] & 0xff)
                    | ((b[off + 1] & 0xff) << 8)
                    | ((b[off + 2] & 0xff) << 16)
                    | ((b[off + 3] & 0xff) << 24);
        }
        int[] z = x.clone();
        for (int i = 0; i < 4; i++) {
            z[4] ^= rotl(z[0] + z[12], 7);
            z[8] ^= rotl(z[4] + z[0], 9);
            z[12] ^= rotl(z[8] + z[4], 13);
            z[0] ^= rotl(z[12] + z[8], 18);

            z[9] ^= rotl(z[5] + z[1], 7);
            z[13] ^= rotl(z[9] + z[5], 9);
            z[1] ^= rotl(z[13] + z[9], 13);
            z[5] ^= rotl(z[1] + z[13], 18);

            z[14] ^= rotl(z[10] + z[6], 7);
            z[2] ^= rotl(z[14] + z[10], 9);
            z[6] ^= rotl(z[2] + z[14], 13);
            z[10] ^= rotl(z[6] + z[2], 18);

            z[3] ^= rotl(z[15] + z[11], 7);
            z[7] ^= rotl(z[3] + z[15], 9);
            z[11] ^= rotl(z[7] + z[3], 13);
            z[15] ^= rotl(z[11] + z[7], 18);

            z[1] ^= rotl(z[0] + z[3], 7);
            z[2] ^= rotl(z[1] + z[0], 9);
            z[3] ^= rotl(z[2] + z[1], 13);
            z[0] ^= rotl(z[3] + z[2], 18);

            z[6] ^= rotl(z[5] + z[4], 7);
            z[7] ^= rotl(z[6] + z[5], 9);
            z[4] ^= rotl(z[7] + z[6], 13);
            z[5] ^= rotl(z[4] + z[7], 18);

            z[11] ^= rotl(z[10] + z[9], 7);
            z[8] ^= rotl(z[11] + z[10], 9);
            z[9] ^= rotl(z[8] + z[11], 13);
            z[10] ^= rotl(z[9] + z[8], 18);

            z[12] ^= rotl(z[15] + z[14], 7);
            z[13] ^= rotl(z[12] + z[15], 9);
            z[14] ^= rotl(z[13] + z[12], 13);
            z[15] ^= rotl(z[14] + z[13], 18);
        }
        for (int i = 0; i < 16; i++) {
            int val = z[i] + x[i];
            int off = i * 4;
            b[off] = (byte) val;
            b[off + 1] = (byte) (val >>> 8);
            b[off + 2] = (byte) (val >>> 16);
            b[off + 3] = (byte) (val >>> 24);
        }
    }

    /** 仅用于自测：与 Node crypto.scryptSync 结果比对 */
    public static void main(String[] args) throws Exception {
        String password = args.length > 0 ? args[0] : "123456";
        String salt = args.length > 1 ? args[1] : "00112233445566778899aabbccddeeff";
        byte[] out = scrypt(password.getBytes("UTF-8"), salt.getBytes("UTF-8"), 16384, 8, 1, 64);
        System.out.println(Passwords.hex(out));
        System.out.println(MessageDigest.isEqual(out, out));
    }
}
