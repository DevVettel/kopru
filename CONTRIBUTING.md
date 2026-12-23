# Katkı Rehberi

Köprü'ye katkı vermek istediğiniz için teşekkürler. Bu rehber, geliştirme ortamını kurup ilk katkınızı göndermeniz için gerekenleri anlatıyor.

Projeye katılan herkesin [davranış kurallarına](./CODE_OF_CONDUCT.md) uyması beklenir. Güvenlik açıklarını issue olarak değil, [güvenlik politikasında](./SECURITY.md) anlatıldığı gibi bildirin.

## Gereksinimler

- **Node.js** `22.18+` ya da `24.11+`. Önerilen sürüm `.nvmrc` dosyasında.
- **pnpm** `10`. Sürüm `package.json` içindeki `packageManager` alanında sabit, `corepack enable` ile kendiliğinden kullanılır.

## Kurulum

```bash
git clone https://github.com/DevVettel/kopru.git
cd kopru
corepack enable
pnpm install
pnpm build
pnpm test
```

Testler ve örnekler hiçbir kimlik bilgisi gerektirmez; hepsi mock server'a karşı çalışır. Kurulumu uçtan uca denemek için `pnpm example:checkout` komutunu çalıştırın.

## Nereden başlamalı?

| Yapmak istediğiniz                         | Başlangıç noktası                                                             |
| ------------------------------------------ | ----------------------------------------------------------------------------- |
| Yeni bir ödeme ya da kargo sağlayıcısı     | [Yeni sağlayıcı ekleme rehberi](./docs/guides/adding-a-provider.md)           |
| Bir akışı gerçek hesap olmadan test etmek  | [Mock server ile test rehberi](./docs/guides/testing-with-mock-server.md)     |
| Hata kodu ya da durum eşlemesini düzeltmek | İlgili paketin `src/errors.ts` / `src/status-map.ts` dosyası ve `NOTES.md`'si |
| Mimariyi etkileyen bir değişiklik          | [ADR süreci](#mimari-kararlar)                                                |

Büyük bir değişikliğe başlamadan önce issue açıp konuşmak, boşa emek harcanmasını önler. Kapsam [yol haritasıyla](./ROADMAP.md) sınırlıdır.

## Depo yapısı

| Dizin       | İçerik                                                            |
| ----------- | ----------------------------------------------------------------- |
| `packages/` | npm'e yayımlanan paketler                                         |
| `examples/` | Yayımlanmayan örnek uygulamalar; testleri CI'da çalışır           |
| `tooling/`  | Paylaşılan TypeScript, ESLint ve tsup ayarları; paket duman testi |
| `docs/`     | Rehberler, ADR'ler, planlar ve terimler sözlüğü                   |

## Sık kullanılan komutlar

| Komut                   | Açıklama                                                                               |
| ----------------------- | -------------------------------------------------------------------------------------- |
| `pnpm build`            | Tüm paketleri derler (ESM + CJS + `.d.ts`)                                             |
| `pnpm typecheck`        | Strict mode tip kontrolü                                                               |
| `pnpm lint`             | ESLint (type-aware) kontrolü                                                           |
| `pnpm test`             | Tüm paketlerin testlerini çalıştırır                                                   |
| `pnpm test:coverage`    | Testleri kapsama raporuyla çalıştırır                                                  |
| `pnpm format`           | Prettier ile biçimlendirir                                                             |
| `pnpm format:check`     | Biçimlendirmeyi denetler (CI'da zorunlu)                                               |
| `pnpm example:checkout` | Örnek alışveriş akışını çalıştırır                                                     |
| `pnpm example:rest`     | REST API'sini kullanan örnek istemciyi çalıştırır                                      |
| `pnpm smoke:packages`   | Paketleri tarball olarak boş bir projeye kurar; ESM/CJS tiplerini ve çalışmasını dener |
| `pnpm smoke:docker`     | `@kopru/server` Docker imajını derler ve mock server'a karşı dener (Docker gerekir)    |
| `pnpm changeset`        | Sürüm notu (changeset) ekler                                                           |

Tek bir paket üzerinde çalışırken filtre kullanabilirsiniz: `pnpm --filter @kopru/core test`

## Kurallar

Kod yazmadan önce şu üç dosyayı okuyun:

| Dosya                                  | İçerik                                                                                              |
| -------------------------------------- | --------------------------------------------------------------------------------------------------- |
| [CLAUDE.md](./CLAUDE.md)               | Kodlama kuralları: TypeScript strict, Zod, dil kuralları, tek doğruluk kaynağı olarak `@kopru/core` |
| [ARCHITECTURE.md](./ARCHITECTURE.md)   | Mimari ve paket sınırları                                                                           |
| [docs/GLOSSARY.md](./docs/GLOSSARY.md) | Türkçe terimlerin koddaki karşılıkları                                                              |

En sık takılınan noktalar:

- Kod, isimlendirme ve commit mesajları **İngilizce**, README ve JSDoc yorumları **Türkçe** yazılır.
- Commit mesajları [Conventional Commits](https://www.conventionalcommits.org/tr/v1.0.0/) biçimindedir: `feat(core): add Money schema`
- `any`, `@ts-ignore` ve varsayılan export (`export default`) kullanılmaz. Lint bunları engeller.
- Sağlayıcı paketleri yalnızca `@kopru/core` paketini import edebilir. Bunu da lint denetler.

## Testler

- Test aracı Vitest'tir. Her mapper, şema ve hata eşlemesi için birim testi yazılır.
- Sağlayıcı paketleri `@kopru/core/testing` içindeki sözleşme testlerini geçmek zorundadır.
- Entegrasyon testleri gerçek sağlayıcılara değil, mock server'a karşı çalışır.
- Kapsama hedefi core için en az %90, sağlayıcı paketleri için en az %80'dir.
- Hata düzeltmelerinde önce hatayı gösteren testi ekleyin.
- Fixture'larda gerçek kart, TCKN, API anahtarı ya da kişisel veri **kullanılmaz.**

## Pull request süreci

1. `main` dalından yeni bir dal açın.
2. Değişikliğinizi testleriyle birlikte yapın.
3. Değişiklik yayımlanan bir paketi etkiliyorsa `pnpm changeset` ile sürüm notu ekleyin.
4. `pnpm format:check && pnpm lint && pnpm typecheck && pnpm test && pnpm build` komutunun hatasız geçtiğinden emin olun.
5. PR'ı açıp şablondaki kontrol listesini doldurun. Birleştirme için CI'ın Node.js 22 ve 24'te yeşil olması gerekir.

## Mimari kararlar

Mimariyi etkileyen bir değişiklik önerecekseniz önce [docs/adr](./docs/adr/) altına bir ADR taslağı koyup tartışmayı orada başlatın.

## Sürüm yayımlama

Bu bölüm depo yöneticileri içindir. Sürümler [Changesets](./.changeset/README.md) ile yönetilir.

npm'e yayın, kalıcı bir token yerine [trusted publishing (OIDC)](https://docs.npmjs.com/trusted-publishers) ile yapılır. npm, 2FA'yı atlayan token'ların doğrudan yayın yetkisini 2027 başında kaldırıyor; depoda `NPM_TOKEN` tutulmaz.

1. `pnpm version-packages` bekleyen changeset'leri tüketir, sürümleri yükseltir ve `CHANGELOG.md` dosyalarını yazar. Sonuç bir PR ile `main` dalına alınır.
2. GitHub Actions'ta **Release** iş akışı önce `dry-run` işaretli olarak çalıştırılır. Deneme; testlere, örnek uygulamaya ve paket duman testine (`pnpm smoke:packages`) ek olarak Docker imajı duman testini (`pnpm smoke:docker`) ve `pnpm publish --dry-run` çıktısını da içerir.
3. Deneme temizse iş akışı `main` dalında `dry-run` kapalı olarak yeniden başlatılır. Yayın, `npm` ortamındaki onaydan sonra yapılır ve sürüm etiketleri depoya gönderilir.
4. npm yayını bitince aynı iş akışı `@kopru/server` imajını `ghcr.io/devvettel/kopru-server` adresine gönderir (`<sürüm>` ve `latest`). Sürüm etiketleri değişmez: `@kopru/server` sürümü yükselmediyse imaj yeniden gönderilmez. İmajdaki bir sağlayıcı düzeltmesinin imaja da girmesi için `@kopru/server`'a da bir changeset ekleyin.

Ön koşullar: npm'de `@kopru` organizasyonunda yayın yetkisi, depoda `npm` adlı bir ortam (onaylayıcı tanımlı, yalnızca `main` dalı) ve her pakette tanımlı bir trusted publisher.

### Trusted publisher ayarı

Her paket için npmjs.com'da **Settings → Trusted publishing → GitHub Actions** altında:

| Alan                 | Değer                  |
| -------------------- | ---------------------- |
| Organization or user | `DevVettel`            |
| Repository           | `kopru`                |
| Workflow filename    | `release.yml`          |
| Environment name     | `npm`                  |
| Allowed actions      | `npm publish` işaretli |

Yeni bir ayar 2 gün içinde ilk başarılı yayınla doğrulanmazsa geçersiz olur; ayarı yayından hemen önce yapın. Yayın çalıştıktan sonra **Settings → Publishing access** altında "Require two-factor authentication and disallow tokens" seçilir.

### İlk yayın (paket npm'de henüz yokken)

Trusted publisher yalnızca npm'de var olan bir pakete tanımlanabildiği için bir paketin ilk sürümü yerelden, 2FA ile yayımlanır:

```bash
git switch main && git pull
pnpm install --frozen-lockfile
pnpm smoke:packages          # derler ve tarball'ları dener
npm login                    # tarayıcıda 2FA ile
pnpm --filter @kopru/<paket> publish   # yalnızca yeni paket; 2FA istenir
git tag "@kopru/<paket>@<sürüm>"
git push origin --tags
```

Yerelde `pnpm changeset publish` çalıştırmayın: npm'de var olan paketlerin yeni sürümlerini de yerelden yayımlar. Ardından yeni paket için yukarıdaki trusted publisher ayarı yapılır ve aynı sürümdeki diğer paketler Release iş akışıyla çıkar. Yeni paket `@kopru/core`'un henüz yayımlanmamış bir sürümüne bağlıysa iş akışı bitene kadar kurulamaz; iki adımı ara vermeden yapın.

### Docker imajının ilk yayını

GHCR yeni bir paketi gizli oluşturur. İlk gönderimden sonra GitHub'da **Packages → kopru-server → Package settings → Change visibility** ile herkese açık yapılır.
