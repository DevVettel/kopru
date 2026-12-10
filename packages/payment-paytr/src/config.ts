import { z } from 'zod';

/** PayTR API kök adresi. PayTR'de ayrı bir test ortamı yoktur; test işlemleri `testMode` ile yapılır. */
export const PAYTR_BASE_URL = 'https://www.paytr.com';

/** PayTR sağlayıcı konfigürasyonu şeması. */
export const PaytrConfigSchema = z
  .object({
    /** PayTR mağaza numarası (`merchant_id`). */
    merchantId: z
      .union([z.string().trim(), z.number().int().positive().transform(String)])
      .pipe(z.string().regex(/^\d+$/, 'merchantId must contain only digits')),
    /** Mağaza parolası (`merchant_key`); token imzalamada anahtar olarak kullanılır. Asla loglanmaz. */
    merchantKey: z.string().trim().min(1),
    /** Mağaza gizli anahtarı (`merchant_salt`). Asla loglanmaz. */
    merchantSalt: z.string().trim().min(1),
    /**
     * `true` ise ödemeler test işlemi olarak gönderilir (`test_mode=1`); mağaza canlı moddayken
     * PayTR test kartlarıyla deneme yapmak için kullanılır. Varsayılan: `false`.
     */
    testMode: z.boolean().default(false),
    /**
     * `true` ise PayTR entegrasyon hatalarını ayrıntılı gösterir (`debug_on=1`). Yalnızca
     * entegrasyon sırasında açılmalıdır. Varsayılan: `false`.
     */
    debug: z.boolean().default(false),
    /** PayTR ödeme ve hata sayfalarının dili. Varsayılan: `tr`. */
    language: z.enum(['tr', 'en']).default('tr'),
    /** Kök adresi elle belirler (örn. mock server: `http://127.0.0.1:4010/paytr`). */
    baseUrl: z.url({ protocol: /^https?$/ }).optional(),
  })
  .transform(({ baseUrl, ...rest }) => ({
    ...rest,
    baseUrl: (baseUrl ?? PAYTR_BASE_URL).replace(/\/+$/, ''),
  }));

/** Kullanıcının verdiği PayTR konfigürasyonu. */
export type PaytrConfigInput = z.input<typeof PaytrConfigSchema>;

/** Doğrulanmış ve kök adresi çözümlenmiş PayTR konfigürasyonu. */
export type PaytrConfig = z.output<typeof PaytrConfigSchema>;
