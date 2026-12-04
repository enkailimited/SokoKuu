import type { ReactNode } from 'react';
import type { Locale } from '../i18n';
import { BrandLogo } from './BrandLogo';

interface LegalPageProps {
  locale: Locale;
  page: 'privacy' | 'terms';
  onBack: () => void;
}

function Section({ title, children }: { title: string; children: ReactNode }) {
  return (
    <section className="space-y-2">
      <h2 className="text-base font-extrabold text-slate-900">{title}</h2>
      <div className="space-y-2 text-sm leading-6 text-slate-600">{children}</div>
    </section>
  );
}

export function LegalPage({ locale, page, onBack }: LegalPageProps) {
  const sw = locale === 'sw';
  const privacy = page === 'privacy';
  const title = privacy
    ? (sw ? 'Sera ya Faragha' : 'Privacy Policy')
    : (sw ? 'Masharti ya Matumizi' : 'Terms of Service');

  return (
    <main className="min-h-screen bg-slate-50 px-4 py-8 sm:px-6">
      <article className="mx-auto max-w-3xl rounded-2xl bg-white p-6 shadow-sm ring-1 ring-slate-200 sm:p-10">
        <header className="mb-8 flex items-start justify-between gap-5 border-b border-slate-100 pb-6">
          <div>
            <BrandLogo size="sm" />
            <h1 className="mt-5 text-2xl font-black tracking-tight text-slate-950">{title}</h1>
            <p className="mt-2 text-xs text-slate-500">
              {sw ? 'Imetumika kuanzia: 4 Desemba 2026' : 'Effective: 4 December 2026'}
            </p>
          </div>
          <button type="button" onClick={onBack} className="rounded-lg px-3 py-2 text-sm font-bold text-emerald-700 hover:bg-emerald-50">
            {sw ? 'Rudi' : 'Back'}
          </button>
        </header>

        {privacy ? <PrivacyContent sw={sw} /> : <TermsContent sw={sw} />}
      </article>
    </main>
  );
}

function PrivacyContent({ sw }: { sw: boolean }) {
  return (
    <div className="space-y-7">
      <Section title={sw ? '1. Dhamira ya sera hii' : '1. Purpose of this policy'}>
        <p>{sw ? 'SokoKuu hutumia taarifa binafsi na za biashara kuwezesha soko la biashara, oda, usafirishaji, malipo, uthibitishaji wa akaunti na usalama wa mfumo. Sera hii inaeleza tunachokusanya, kwa nini, na chaguo zako.' : 'SokoKuu uses personal and business information to operate its marketplace, orders, delivery, payments, account verification, and platform security. This policy explains what we collect, why, and your choices.'}</p>
      </Section>
      <Section title={sw ? '2. Taarifa tunazokusanya' : '2. Information we collect'}>
        <ul className="list-disc space-y-1 pl-5">
          <li>{sw ? 'Taarifa za akaunti: jina, namba ya simu, jukumu la akaunti, lugha na mapendeleo.' : 'Account information: name, phone number, account role, language, and preferences.'}</li>
          <li>{sw ? 'Taarifa za biashara: jina la biashara, matawi, bidhaa, bei, stok, picha na mawasiliano ya uendeshaji.' : 'Business information: business name, branches, products, prices, stock, images, and operational contacts.'}</li>
          <li>{sw ? 'Taarifa za oda na delivery: oda, risiti, anwani, maelekezo ya delivery, na location/route inapohitajika kutimiza oda.' : 'Order and delivery information: orders, receipts, addresses, delivery instructions, and location/route information where needed to fulfil an order.'}</li>
          <li>{sw ? 'Taarifa za malipo: kumbukumbu ya muamala, rejea za mtoa huduma, kiasi, hali ya malipo na mtandao wa simu. Hatuhifadhi PIN ya mobile-money au taarifa za kadi.' : 'Payment information: transaction records, provider references, amount, status, and mobile network. We do not store mobile-money PINs or card details.'}</li>
          <li>{sw ? 'Taarifa za usalama: IP address, session/security logs, refresh-session taarifa, na kumbukumbu za matumizi zinazohitajika kuzuia fraud, abuse au access isiyoruhusiwa.' : 'Security information: IP address, session/security logs, refresh-session data, and operational records needed to prevent fraud, abuse, or unauthorized access.'}</li>
        </ul>
      </Section>
      <Section title={sw ? '3. Jinsi tunavyotumia data' : '3. How we use data'}>
        <p>{sw ? 'Tunatumia data kutoa na kuboresha huduma, kuthibitisha watumiaji, kuwasilisha oda, kuwasiliana kwa SMS/notifications, kushughulikia malipo na migogoro, kutimiza wajibu wa kisheria, na kulinda watumiaji pamoja na mfumo.' : 'We use data to provide and improve the service, verify users, fulfil orders, send SMS/notifications, handle payments and disputes, meet legal obligations, and protect users and the platform.'}</p>
      </Section>
      <Section title={sw ? '4. Kushiriki data' : '4. Sharing information'}>
        <p>{sw ? 'Tunashiriki data ndogo inayohitajika na wahusika wa oda (mnunuzi, Merchant, Supplier au dereva), na watoa huduma wanaotusaidia kutuma SMS, kuchakata malipo, kuhifadhi picha, hosting na usalama. Hatuuzi taarifa binafsi au za biashara kwa ajili ya advertising ya wengine.' : 'We share the minimum necessary data with order participants (buyer, Merchant, Supplier, or driver) and providers that help us send SMS, process payments, store images, host, and secure the service. We do not sell personal or business information for others’ advertising.'}</p>
      </Section>
      <Section title={sw ? '5. Uhifadhi na usalama' : '5. Retention and security'}>
        <p>{sw ? 'Tunatumia access controls, encryption in transit, session controls, audit logs, rate limits na backups zinazodhibitiwa. Tunahifadhi data kwa muda unaohitajika kutoa huduma, kushughulikia migogoro, fraud, accounting na wajibu wa kisheria; baadhi ya records za fedha na audit zinaweza kubaki kwa muda mrefu.' : 'We use access controls, encryption in transit, session controls, audit logs, rate limits, and controlled backups. We retain data as needed to provide the service, resolve disputes, prevent fraud, support accounting, and meet legal obligations; some financial and audit records may be retained longer.'}</p>
      </Section>
      <Section title={sw ? '6. Haki na maombi yako' : '6. Your rights and requests'}>
        <p>{sw ? 'Unaweza kusahihisha taarifa za profile, kuomba ufafanuzi wa data inayotumika, au kuomba account/data deletion kupitia support ya SokoKuu. Maombi yanaweza kuwa na mipaka pale data inahitajika kwa sheria, usalama, fraud prevention, accounting au kutatua mgogoro.' : 'You may correct profile information, request information about data in use, or request account/data deletion through SokoKuu support. Requests may be limited where data is required for law, security, fraud prevention, accounting, or dispute resolution.'}</p>
      </Section>
    </div>
  );
}

function TermsContent({ sw }: { sw: boolean }) {
  return (
    <div className="space-y-7">
      <Section title={sw ? '1. Kukubali masharti' : '1. Acceptance'}><p>{sw ? 'Kwa kutumia SokoKuu unakubali masharti haya na Sera ya Faragha. Ikiwa unatumia akaunti kwa niaba ya biashara, unathibitisha una mamlaka ya kuifungamanisha biashara hiyo na masharti haya.' : 'By using SokoKuu, you accept these terms and the Privacy Policy. If you use an account for a business, you confirm that you are authorized to bind that business to these terms.'}</p></Section>
      <Section title={sw ? '2. Akaunti na usalama' : '2. Accounts and security'}><p>{sw ? 'Weka namba ya simu, taarifa za biashara na credentials zako sahihi; usishiriki OTP, PIN au access token. Tuarifu support mara moja ukiamini akaunti yako imetumiwa bila ruhusa.' : 'Keep your phone number, business information, and credentials accurate; do not share OTPs, PINs, or access tokens. Notify support immediately if you believe your account has been used without authorization.'}</p></Section>
      <Section title={sw ? '3. Matumizi yanayoruhusiwa' : '3. Permitted use'}><p>{sw ? 'Usitumie SokoKuu kwa fraud, bidhaa/bei za uongo, kutuma maudhui haramu, kukusanya data ya wengine bila ruhusa, kujaribu kuvunja usalama, au kuingilia huduma. Tunaruhusu kusimamisha au kuzuia akaunti inayokiuka masharti haya.' : 'Do not use SokoKuu for fraud, false products/prices, unlawful content, collecting others’ data without permission, attempting to defeat security, or disrupting the service. We may suspend or restrict accounts that breach these terms.'}</p></Section>
      <Section title={sw ? '4. Oda, delivery na malipo' : '4. Orders, delivery, and payments'}><p>{sw ? 'Wahusika wa oda wanawajibika kwa usahihi wa bidhaa, bei, kiasi, anwani na uthibitisho. Malipo ya mobile-money huchakatwa na mtoa huduma wa malipo; hali ya muamala na records za mfumo hutumika kusuluhisha tofauti. Ada zinazotangazwa kabla ya checkout zinaweza kutumika kwa roles/servisi zinazostahili.' : 'Order participants are responsible for accurate products, prices, quantities, addresses, and confirmations. Mobile-money payments are processed by the payment provider; transaction status and system records are used to resolve discrepancies. Fees disclosed before checkout may apply to eligible roles/services.'}</p></Section>
      <Section title={sw ? '5. Huduma ya kidijitali' : '5. Digital service'}><p>{sw ? 'Tunajitahidi huduma ipatikane kwa usalama, lakini availability inaweza kuathiriwa na network, mobile-money providers, maintenance au matukio yasiyo chini ya udhibiti wetu. Hii haiondoi haki zozote ambazo sheria zinazotumika haziwezi kuondoa.' : 'We work to keep the service secure and available, but availability can be affected by networks, mobile-money providers, maintenance, or events beyond our control. This does not remove rights that applicable law cannot exclude.'}</p></Section>
      <Section title={sw ? '6. Mabadiliko na support' : '6. Changes and support'}><p>{sw ? 'Tunaweza kubadilisha masharti haya kwa notice inayofaa ndani ya huduma. Kwa maswali, disputes au maombi ya data, tumia SokoKuu support channel.' : 'We may update these terms with appropriate notice within the service. For questions, disputes, or data requests, use the SokoKuu support channel.'}</p></Section>
    </div>
  );
}
