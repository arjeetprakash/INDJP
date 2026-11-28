import pg from "pg";
import bcrypt from "bcryptjs";
import { defaultJoinForm } from "./form-config.js";
import { PGlite } from "@electric-sql/pglite";

const { Pool } = pg;
const useLocalDatabase = !process.env.DATABASE_URL && process.env.NODE_ENV !== "production";

if (!process.env.DATABASE_URL && !useLocalDatabase) {
  throw new Error("DATABASE_URL is required.");
}

let localDatabase;
export let pool;

if (useLocalDatabase) {
  localDatabase = new PGlite(process.env.LOCAL_DATABASE_DIR || "./.local-data");
  await localDatabase.waitReady;
  pool = {
    query: (sql, params) => {
      if (!params && sql.includes(";")) return localDatabase.exec(sql);
      return localDatabase.query(sql, params);
    },
    end: () => localDatabase.close(),
  };
  console.info("Using local embedded PostgreSQL database at ./.local-data.");
} else {
  pool = new Pool({
    connectionString: process.env.DATABASE_URL,
    ssl: process.env.DATABASE_URL.includes("localhost")
      ? false
      : { rejectUnauthorized: false },
  });
}

export const isLocalDatabase = useLocalDatabase;

export async function initializeDatabase() {
  await pool.query(`
    CREATE TABLE IF NOT EXISTS admins (
      id BIGSERIAL PRIMARY KEY,
      email TEXT NOT NULL UNIQUE,
      password_hash TEXT NOT NULL,
      created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
    );
    CREATE TABLE IF NOT EXISTS page_content (
      locale TEXT PRIMARY KEY CHECK (locale IN ('hi', 'en')),
      hero_title TEXT NOT NULL,
      hero_text TEXT NOT NULL,
      hero_cta TEXT NOT NULL,
      hero_image TEXT NOT NULL DEFAULT '',
      history_image TEXT NOT NULL DEFAULT '',
      about_title TEXT NOT NULL,
      about_text TEXT NOT NULL,
      commitments_text TEXT NOT NULL DEFAULT '',
      ideology_text TEXT NOT NULL DEFAULT '',
      message_text TEXT NOT NULL DEFAULT '',
      history_title TEXT NOT NULL,
      history_text TEXT NOT NULL,
      join_title TEXT NOT NULL,
      join_text TEXT NOT NULL,
      president_title TEXT NOT NULL,
      president_image TEXT NOT NULL DEFAULT '',
      president_text TEXT NOT NULL,
      updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
    );
    CREATE TABLE IF NOT EXISTS articles (
      id BIGSERIAL PRIMARY KEY,
      locale TEXT NOT NULL CHECK (locale IN ('hi', 'en')),
      title TEXT NOT NULL,
      slug TEXT NOT NULL,
      summary TEXT NOT NULL DEFAULT '',
      body TEXT NOT NULL,
      image_url TEXT NOT NULL DEFAULT '',
      published BOOLEAN NOT NULL DEFAULT FALSE,
      published_at TIMESTAMPTZ,
      created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
      updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
      UNIQUE (locale, slug)
    );
    CREATE TABLE IF NOT EXISTS events (
      id BIGSERIAL PRIMARY KEY,
      locale TEXT NOT NULL CHECK (locale IN ('hi', 'en')),
      title TEXT NOT NULL,
      slug TEXT NOT NULL,
      summary TEXT NOT NULL DEFAULT '',
      body TEXT NOT NULL,
      location TEXT NOT NULL DEFAULT '',
      starts_at TIMESTAMPTZ,
      image_url TEXT NOT NULL DEFAULT '',
      published BOOLEAN NOT NULL DEFAULT FALSE,
      created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
      updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
      UNIQUE (locale, slug)
    );
    CREATE TABLE IF NOT EXISTS submissions (
      id BIGSERIAL PRIMARY KEY,
      kind TEXT NOT NULL CHECK (kind IN ('membership', 'contact')),
      locale TEXT NOT NULL CHECK (locale IN ('hi', 'en')),
      name TEXT NOT NULL,
      email TEXT NOT NULL,
      phone TEXT NOT NULL DEFAULT '',
      location TEXT NOT NULL DEFAULT '',
      message TEXT NOT NULL DEFAULT '',
      answers JSONB NOT NULL DEFAULT '[]'::jsonb,
      consent_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
      created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
    );
    CREATE TABLE IF NOT EXISTS join_form_config (
      locale TEXT PRIMARY KEY CHECK (locale IN ('hi', 'en')),
      definition JSONB NOT NULL,
      updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
    );
    CREATE TABLE IF NOT EXISTS media (
      id BIGSERIAL PRIMARY KEY,
      filename TEXT NOT NULL UNIQUE,
      alt_text TEXT NOT NULL DEFAULT '',
      created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
    );
    CREATE TABLE IF NOT EXISTS homepage_slides (
      id BIGSERIAL PRIMARY KEY,
      locale TEXT NOT NULL CHECK (locale IN ('hi', 'en')),
      title TEXT NOT NULL,
      caption TEXT NOT NULL DEFAULT '',
      image_url TEXT NOT NULL,
      image_fit TEXT NOT NULL DEFAULT 'cover' CHECK (image_fit IN ('cover', 'contain')),
      position INTEGER NOT NULL DEFAULT 1,
      published BOOLEAN NOT NULL DEFAULT TRUE,
      created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
      updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
    );
    CREATE INDEX IF NOT EXISTS articles_published_idx
      ON articles (locale, published, published_at DESC);
    CREATE INDEX IF NOT EXISTS events_published_idx
      ON events (locale, published, starts_at);
    CREATE INDEX IF NOT EXISTS submissions_created_idx
      ON submissions (created_at DESC);
    CREATE INDEX IF NOT EXISTS homepage_slides_published_idx
      ON homepage_slides (locale, published, position, id);
  `);
  await pool.query(
    "ALTER TABLE submissions ADD COLUMN IF NOT EXISTS consent_at TIMESTAMPTZ NOT NULL DEFAULT NOW()",
  );
  await pool.query(`
    ALTER TABLE submissions ADD COLUMN IF NOT EXISTS answers JSONB NOT NULL DEFAULT '[]'::jsonb;
    ALTER TABLE submissions ALTER COLUMN name SET DEFAULT '';
    ALTER TABLE submissions ALTER COLUMN email SET DEFAULT '';
  `);
  for (const locale of ["hi", "en"]) {
    await pool.query(
      `INSERT INTO join_form_config (locale, definition)
       VALUES ($1, $2::jsonb)
       ON CONFLICT (locale) DO NOTHING`,
      [locale, JSON.stringify(defaultJoinForm(locale))],
    );
  }
  await pool.query(`
    ALTER TABLE page_content ADD COLUMN IF NOT EXISTS history_image TEXT NOT NULL DEFAULT '';
    ALTER TABLE page_content ADD COLUMN IF NOT EXISTS history_title TEXT NOT NULL DEFAULT '';
    ALTER TABLE page_content ADD COLUMN IF NOT EXISTS history_text TEXT NOT NULL DEFAULT '';
    ALTER TABLE page_content ADD COLUMN IF NOT EXISTS commitments_text TEXT NOT NULL DEFAULT '';
    ALTER TABLE page_content ADD COLUMN IF NOT EXISTS ideology_text TEXT NOT NULL DEFAULT '';
    ALTER TABLE page_content ADD COLUMN IF NOT EXISTS message_text TEXT NOT NULL DEFAULT '';
    ALTER TABLE page_content ADD COLUMN IF NOT EXISTS president_title TEXT NOT NULL DEFAULT '';
    ALTER TABLE page_content ADD COLUMN IF NOT EXISTS president_image TEXT NOT NULL DEFAULT '';
    ALTER TABLE page_content ADD COLUMN IF NOT EXISTS president_text TEXT NOT NULL DEFAULT '';
  `);

  const content = [
    {
      locale: "hi",
      hero_title: "जनता की पार्टी, जनता के साथ",
      hero_text:
        "लोकतंत्र, पारदर्शिता और सामाजिक न्याय के मूल्यों पर आधारित जनसेवा का संकल्प।",
      hero_cta: "हमसे जुड़ें",
      about_title: "जनता की आवाज़, लोकतंत्र का विश्वास",
      about_text:
        "भारत की लोकतांत्रिक परंपराओं, सामाजिक न्याय, किसान सम्मान, युवा शक्ति और राष्ट्रनिर्माण के संकल्प को लेकर “भारतीय राष्ट्रीय लोकतांत्रिक जनता पार्टी (INDJP)” एक नई वैचारिक पहल है। यह केवल एक राजनीतिक दल नहीं, बल्कि लोकनायक जयप्रकाश नारायण, चौधरी चरण सिंह, अटल बिहारी वाजपेयी, चन्द्रशेखर और जननायकों के अधूरे सपनों को पूरा करने का एक राष्ट्रीय आंदोलन है।\n\nहमारा उद्देश्य सत्ता प्राप्त करना मात्र नहीं, बल्कि एक ऐसे भारत का निर्माण करना है जहाँ लोकतंत्र केवल चुनाव तक सीमित न रहकर जनता की वास्तविक भागीदारी का माध्यम बने। जहाँ किसान सम्मानित हो, युवा आत्मनिर्भर हो, मजदूर सुरक्षित हो, महिलाएँ सशक्त हों और हर नागरिक को समान अवसर प्राप्त हो।",
      commitments_text:
        "समृद्ध किसान|भारत की आत्मा गाँवों में बसती है। किसान केवल अन्नदाता नहीं, बल्कि राष्ट्र की रीढ़ हैं। हम किसानों को उचित मूल्य, आधुनिक तकनीक, सिंचाई सुविधाएँ, कर्ज राहत और कृषि आधारित उद्योगों के माध्यम से आत्मनिर्भर बनाने के लिए प्रतिबद्ध हैं।\nशक्तिशाली युवा|युवा भारत की ऊर्जा हैं। हम शिक्षा, रोजगार, स्टार्टअप, कौशल विकास और तकनीकी नवाचार के माध्यम से युवाओं को राष्ट्र निर्माण का नेतृत्व देने का संकल्प लेते हैं।\nमजबूत लोकतंत्र|हम लोकतंत्र को परिवारवाद, भ्रष्टाचार और धनबल से मुक्त कर जनबल आधारित राजनीति को बढ़ावा देंगे। हमारा विश्वास है कि राजनीति सेवा का माध्यम होनी चाहिए, सत्ता का नहीं।\nनया भारत निर्माण|एक ऐसा भारत जहाँ विकास केवल बड़े शहरों तक सीमित न हो, बल्कि गाँव-गाँव तक पहुँचे। जहाँ सामाजिक समरसता, राष्ट्रीय एकता और सांस्कृतिक गौरव के साथ आधुनिक भारत का निर्माण हो।",
      ideology_text:
        "लोकतंत्र और संविधान सर्वोपरि\nराष्ट्रहित सर्वोच्च\nकिसान, युवा और मजदूर केंद्र में\nभ्रष्टाचार मुक्त शासन\nसामाजिक न्याय और समान अवसर\nशिक्षा, स्वास्थ्य और रोजगार पर विशेष बल\nभारतीय संस्कृति और सभ्यता का संरक्षण",
      message_text:
        "जनता की पार्टी, जनता के साथ\nधनबल नहीं, जनबल की राजनीति\nआओ मिलकर जे.पी. के सपनों का भारत बनाएं",
      history_title: "जनता पार्टी की विरासत और हमारा संकल्प",
      history_text:
        "1977 में लोकनायक जयप्रकाश नारायण के मार्गदर्शन में कांग्रेस विरोधी शक्तियों को एकजुट कर जनता पार्टी का गठन हुआ। यह केवल एक राजनीतिक दल नहीं, बल्कि आपातकाल, तानाशाही प्रवृत्तियों, भ्रष्टाचार और लोकतांत्रिक मूल्यों के हनन के विरुद्ध देशव्यापी जनआंदोलन का परिणाम था। जनता पार्टी की सरकार बनने पर प्रख्यात गांधीवादी विचारक मोरारजी देसाई प्रधानमंत्री बने तथा चंद्रशेखर जी अध्यक्ष बने। उनके नेतृत्व में लोकतंत्र की पुनर्स्थापना, नागरिक अधिकारों की रक्षा और संवैधानिक संस्थाओं की गरिमा को पुनर्जीवित करने का प्रयास किया गया।\n\nउस समय जनता पार्टी के प्रमुख नेताओं में चौधरी चरण सिंह, अटल बिहारी वाजपेयी, जगजीवन राम, लालकृष्ण आडवाणी, राज नारायण, जॉर्ज फर्नांडिस तथा मधु लिमये जैसे अनेक नेता शामिल थे। इन नेताओं ने लोकतंत्र, सामाजिक न्याय, किसान हित, अभिव्यक्ति की स्वतंत्रता और राष्ट्रीय एकता के लिए संघर्ष किया। जनता पार्टी ने भारतीय राजनीति में वैकल्पिक राजनीति की एक नई धारा प्रस्तुत की, जिसने सत्ता को जनता के प्रति जवाबदेह बनाने का संदेश दिया।\n\nकिन्तु समय के साथ सत्ता संघर्ष, वैचारिक मतभेद और व्यक्तिगत महत्वाकांक्षाओं के कारण जनता पार्टी कमजोर होती चली गई। लोकतांत्रिक मूल्यों और संपूर्ण क्रांति के आदर्शों को जिस प्रकार लागू किया जाना चाहिए था, वह पूर्ण रूप से संभव नहीं हो सका। आज भी देश में बढ़ती महंगाई, बेरोजगारी, भ्रष्टाचार, सामाजिक असमानता तथा लोकतांत्रिक संस्थाओं पर बढ़ते दबाव को देखते हुए लोकनायक जयप्रकाश नारायण के विचार अत्यंत प्रासंगिक प्रतीत होते हैं।\n\nइन्हीं आदर्शों, गांधीवादी मूल्यों और लोकनायक जयप्रकाश नारायण के सपनों को साकार करने की दिशा में भारतीय राष्ट्रीय लोकतांत्रिक जनता पार्टी के गठन का उद्देश्य एक स्वच्छ, पारदर्शी, जनोन्मुखी और लोकतांत्रिक राजनीतिक विकल्प प्रस्तुत करना है। यह दल लोकतंत्र की रक्षा, सामाजिक समरसता, किसानों, युवाओं, मजदूरों और वंचित वर्गों के अधिकारों की सुरक्षा तथा राष्ट्रहित को सर्वोपरि मानते हुए जनसेवा के मार्ग पर आगे बढ़ने का संकल्प लेता है।\n\n1974–75 के महंगाई, भ्रष्टाचार और संपूर्ण क्रांति आंदोलन ने भारतीय राजनीति को एक नई दिशा प्रदान की। लोकनायक जयप्रकाश नारायण के आह्वान से प्रेरित होकर बनी जनता पार्टी तथा बाद में भारतीय जनता पार्टी से देश को वैचारिक परिवर्तन और लोकतांत्रिक मूल्यों की पुनर्स्थापना की अपेक्षा थी, किंतु समय के साथ ये दल भी जयप्रकाश नारायण के सपनों को पूर्ण रूप से साकार नहीं कर सके। लोकतांत्रिक मूल्यों में निरंतर गिरावट, सत्ता-केंद्रित राजनीति, वैचारिक विचलन और बढ़ते जनअविश्वास ने देश की राजनीतिक व्यवस्था को गंभीर चुनौती दी है।\n\nऐसे दौर में राष्ट्र को पुनः एक ऐसे वैचारिक एवं नैतिक विकल्प की आवश्यकता महसूस हो रही है, जो लोकतंत्र, पारदर्शिता, सामाजिक न्याय और राष्ट्रहित को सर्वोपरि मानकर कार्य करे। इसी उद्देश्य और संकल्प के साथ 27 मई 2026 को पटना स्थित इंडियन मेडिकल एसोसिएशन सभागार में “भारतीय राष्ट्रीय लोकतांत्रिक जनता पार्टी” के गठन की घोषणा की गई। यह नवगठित दल लोकतांत्रिक मूल्यों के पुनर्स्थापन, जनआकांक्षाओं को नई दिशा देने तथा लोकनायक जयप्रकाश नारायण के सपनों का भारत निर्माण करने के संकल्प के साथ आगे बढ़ रहा है।",
      president_title: "डॉ रामाशीष राय जी का, 51 वर्षों का राजनीतिक सफर",
      president_text:
        "श्री रामाशीष राय का राजनीतिक सफर छात्र जीवन से शुरू हो गया था। 1974–1975 में महंगाई और भ्रष्टाचार को लेकर छात्र, किसान और जवान सड़कों पर थे। विद्यार्थी, शिक्षक और सामाजिक कार्यकर्ता आंदोलन में जुड़े थे; उन्हीं के संपर्क से इनके जीवन की धारा राजनीति की तरफ मुड़ गई।\n\nश्री राय मूलतः किसान परिवार में पले-बढ़े और कृषि कार्य से जुड़े रहे। प्राथमिक शिक्षा गांव के पास प्राइमरी पाठशाला धर्मचौरा और हाई स्कूल आचार्य नरेंद्र देव इंटर कॉलेज, पथरदेवा से प्राप्त की। उन्होंने वी.ए. संत बिनोवा कॉलेज, देवरिया से और राजनीतिक शास्त्र में एम.ए. गोरखपुर विश्वविद्यालय से किया। श्री रामाशीष राय के पिता श्री पौहारी राय और माता त्रेतावती देवी कृषि और घरेलू कार्य से जुड़े रहे। दादा श्री समेश्वर राय आज़ाद हिंद फौज की 7वीं गोरिल्ला ब्रिगेड में सैनिक थे।\n\n1975 के आपातकाल के दिनों में श्री राय छात्र युवा वाहिनी से जुड़े और विद्यार्थियों के साथ कार्य किया। 1977 लोकसभा चुनाव में सक्रिय भागीदारी की। लोकनायक जयप्रकाश नारायण, अटल बिहारी वाजपेयी और चौधरी चरण सिंह से प्रभावित रहे। जनता पार्टी के नेताओं ने 1978 में जनता युवा मोर्चा का ब्लॉक अध्यक्ष बनाया; वहीं से उनके राजनीतिक जीवन की दिशा बदली।\n\n1980 में जनता पार्टी बिखर गई। श्री अटल बिहारी वाजपेयी के व्यक्तित्व और भाषण शैली से प्रभावित होकर भारतीय जनता पार्टी में जुड़े और ब्लॉक महामंत्री बनाए गए। सक्रियता के कारण 1982 में भाजपा के ब्लॉक अध्यक्ष चुने गए और संगठन को मजबूत किया। उनके कार्य और रणनीति से तत्कालीन कसया विधानसभा में भाजपा को सफलता मिली, जिसमें पथरदेवा ब्लॉक से उल्लेखनीय समर्थन मिला।\n\nसंगठन में ईमानदारी और परिश्रम को देखते हुए उन्हें जिला मंत्री बनाया गया। 1984 में युवा मोर्चा का जिला अध्यक्ष, 1987 में प्रदेश उपाध्यक्ष, 1988 में महामंत्री तथा 1991 में प्रदेश अध्यक्ष बनाया गया। 1991 में फाजिलनगर से चुनाव लड़ने का निर्णय हुआ, किंतु टिकट वापस ले लिया गया।\n\n1993 में रामाशीष राय को फाजिलनगर से टिकट मिला। 1996 में चुनाव की तैयारी के बाद भी टिकट नहीं मिला। 1997 में राज्यपाल द्वारा विधान परिषद में मनोनीत किए गए। 1993 में भाजयुमो के राष्ट्रीय सचिव, 1996 में राष्ट्रीय उपाध्यक्ष और 1998 में भारतीय जनता युवा मोर्चा के राष्ट्रीय अध्यक्ष मनोनीत हुए। अक्टूबर 2000 तक इस पद पर रहे और अपना कार्यभार श्री शिवराज चौहान को सौंपा।\n\n2002–2003 में केंद्रीय नेतृत्व के कुछ नेताओं के कहने पर भाजपा व सपा सरकार के विरुद्ध संघर्ष का मोर्चा खोला और भाजपा बचाओ समिति बनाई। 24 विधायकों के साथ भाजपा बचाओ मोर्चा ने प्रदेश की सरकार को झुकाया, जिसके कारण पार्टी से निष्कासित हुए। 4 अगस्त 2003 को भाजपा ने उन्हें छह वर्षों के लिए पार्टी से बाहर कर दिया। 2004 लोकसभा चुनाव में कांग्रेस पार्टी ने उन्हें टिकट दिया और उन्होंने सीमित साधनों के सहारे 16,000 वोट प्राप्त किए। राष्ट्रीय अध्यक्ष भाजयुमो के रूप में उन्होंने देशभर में दौरे, यात्राएं और पदयात्राएं कीं।\n\n2021 में वे लोकदल से जुड़े और बाद में उत्तर प्रदेश के पार्टी अध्यक्ष बने। संगठन मजबूत किया और किसानों तथा छात्रों के सवालों पर अपनी प्रतिक्रिया देते रहे। छात्र-छात्राओं पर हुए अत्याचार से मर्माहत होकर प्रदेश अध्यक्ष और सदस्यता से त्यागपत्र दिया। श्री राय लोकनायक जयप्रकाश नारायण की संपूर्ण क्रांति और आमूलचूल परिवर्तन के कार्यकर्ता रहे हैं। लोकतंत्र, संवैधानिक परंपराओं और सामाजिक-आर्थिक बदलाव की राजनीति के लिए आज भी भारतीय राष्ट्रीय लोकतांत्रिक जनता पार्टी के अध्यक्ष के रूप में सक्रिय हैं।\n\nबदलेगा भारत।\nबदलेगी राजनीति।\nहम देश के, देश हमारा।\nजन-जन का हो यह नारा।",
      join_title: "INDJP से क्यों जुड़ें",
      join_text:
        "क्योंकि यह केवल एक पार्टी नहीं, बल्कि देश के हर उस नागरिक की आवाज़ है जो ईमानदार राजनीति, पारदर्शी शासन और राष्ट्रहित की राजनीति चाहता है। यह उन युवाओं का मंच है जो बदलाव चाहते हैं। यह उन किसानों का संकल्प है जो सम्मान चाहते हैं। यह उन नागरिकों की उम्मीद है जो मजबूत और आत्मनिर्भर भारत का सपना देखते हैं।",
    },
    {
      locale: "en",
      hero_title: "A people's party, standing with the people",
      hero_text:
        "A commitment to public service grounded in democracy, transparency and social justice.",
      hero_cta: "Get involved",
      about_title: "The people's voice. Democracy's promise.",
      about_text:
        "The Bharatiya Rashtriya Loktantrik Janata Party (INDJP) is a new political initiative committed to India's democratic traditions, social justice, respect for farmers, the strength of young people and nation-building. It is not only a political party, but a national movement to carry forward the unfinished dreams of Loknayak Jayaprakash Narayan, Chaudhary Charan Singh, Atal Bihari Vajpayee, Chandrashekhar and other people's leaders.\n\nOur purpose is not merely to gain power, but to build an India where democracy goes beyond elections and enables meaningful public participation; where farmers are respected, young people are self-reliant, workers are secure, women are empowered and every citizen has equal opportunity.",
      commitments_text:
        "Prosperous farmers|Villages are the soul of India. Farmers are not only food providers but the backbone of the nation. We are committed to fair prices, modern technology, irrigation, debt relief and agriculture-based industries that help farmers become self-reliant.\nEmpowered youth|Young people are India's energy. We are committed to enabling them to lead nation-building through education, employment, startups, skills development and technological innovation.\nStrong democracy|We will promote people-powered politics and work to free democracy from dynastic control, corruption and money power. Our belief is that politics should be a means of service, not a route to power.\nBuilding a new India|We envision development reaching every village, not only large cities, alongside social harmony, national unity, cultural confidence and a modern India.",
      ideology_text:
        "Democracy and the Constitution come first\nNational interest above all\nFarmers, youth and workers at the centre\nClean governance, free from corruption\nSocial justice and equal opportunity\nEducation, healthcare and employment\nProtecting India's culture and heritage",
      message_text:
        "A people's party, standing with the people\nPeople's power, not money power\nTogether, let us build the India of Jayaprakash Narayan's dreams",
      history_title: "Our roots. Our democratic promise.",
      history_text:
        "In 1977, guided by Loknayak Jayaprakash Narayan, opposition forces came together to form the Janata Party. It was more than a political party: it grew from a nationwide movement against the Emergency, authoritarianism, corruption and the erosion of democratic values. Morarji Desai became Prime Minister and Chandrashekhar became party president. Their leadership sought to restore democracy, protect civil rights and renew respect for constitutional institutions.\n\nThe Janata Party brought together leaders including Chaudhary Charan Singh, Atal Bihari Vajpayee, Jagjivan Ram, Lal Krishna Advani, Raj Narain, George Fernandes and Madhu Limaye. They worked for democracy, social justice, farmers, freedom of expression and national unity. The party offered a new path in Indian politics and called for public accountability.\n\nOver time, internal divisions and differences weakened the Janata Party. The ideals of democratic renewal and Total Revolution remained unfinished. Today, concerns about inflation, unemployment, corruption, inequality and pressure on democratic institutions make Jayaprakash Narayan's ideas deeply relevant.\n\nInspired by those ideals and Gandhian values, the Bharatiya Rashtriya Loktantrik Janata Party seeks to offer a clean, transparent, people-oriented and democratic political alternative. It is committed to democracy, social harmony and the rights of farmers, young people, workers and disadvantaged communities.\n\nThe 1974–75 movement against inflation and corruption, and the call for Total Revolution, gave Indian politics a new direction. The country hoped that the Janata Party and later political movements would renew democratic values, but public trust and democratic institutions continue to face serious challenges.\n\nThe party was announced on 27 May 2026 at the Indian Medical Association auditorium in Patna. It moves forward with a commitment to renew democratic values, give voice to public aspirations and work towards the India envisioned by Loknayak Jayaprakash Narayan.",
      president_title: "Dr. Ramashish Rai: 51 years in public life",
      president_text:
        "Shri Ramashish Rai's political journey began as a student. In 1974–75, students, farmers and young people took to the streets over inflation and corruption. Students, teachers and social workers joined the movement, and these experiences drew him towards public life.\n\nRaised in a farming family, Shri Rai remained connected to agriculture. He studied at the primary school in Dharmchaura and Acharya Narendra Dev Inter College in Pathardewa, completed his B.A. at Sant Binova College in Deoria, and earned an M.A. in Political Science from Gorakhpur University. His parents, Shri Pauhari Rai and Smt. Tretavati Devi, worked in farming and the home. His grandfather, Shri Sameshwar Rai, served in the 7th Guerrilla Brigade of the Azad Hind Fauj.\n\nDuring the Emergency in 1975, he worked with the Chhatra Yuva Vahini and students, and took an active part in the 1977 Lok Sabha election. Inspired by Loknayak Jayaprakash Narayan, Atal Bihari Vajpayee and Chaudhary Charan Singh, he became block president of the Janata Yuva Morcha in 1978.\n\nAfter the Janata Party split in 1980, he joined the Bharatiya Janata Party and served as block general secretary. He was elected block president in 1982 and worked to strengthen the organisation. He later served as district minister, district president of the youth wing, state vice-president in 1987, state general secretary in 1988 and state president in 1991.\n\nHe contested from Fazilnagar in 1993 and was nominated to the Legislative Council by the Governor in 1997. He served as national secretary of the Bharatiya Janata Yuva Morcha in 1993, national vice-president in 1996 and national president from 1998 until October 2000, when he handed over charge to Shri Shivraj Chauhan.\n\nIn 2002–03, he helped organise the BJP Bachao Samiti and a movement involving 24 legislators. He was expelled from the BJP in 2003. The Congress nominated him for the 2004 Lok Sabha election, where he received 16,000 votes. As national president of the youth organisation, he travelled widely and led marches and national-security journeys.\n\nHe joined Lok Dal in 2021 and later served as its Uttar Pradesh president, strengthening the organisation and speaking on issues affecting farmers and students. He resigned after becoming distressed by violence against students. Guided by Jayaprakash Narayan's Total Revolution, he continues to work for democratic and constitutional values, social and economic change, and public service as president of the Bharatiya Rashtriya Loktantrik Janata Party.\n\nIndia will change.\nPolitics will change.\nWe are of this country, and this country is ours.\nLet this be the voice of every person.",
      join_title: "Why join INDJP?",
      join_text:
        "Because this is not just a party; it is the voice of every citizen who wants honest politics, transparent governance and a politics that puts the national interest first. It is a platform for young people who want change, a commitment to farmers who seek respect, and a source of hope for citizens who dream of a strong and self-reliant India.",
    },
  ];

  for (const page of content) {
    await pool.query(
      `INSERT INTO page_content
        (locale, hero_title, hero_text, hero_cta, hero_image, history_image,
         about_title, about_text, commitments_text, ideology_text, message_text,
         history_title, history_text, join_title, join_text,
         president_title, president_image, president_text)
       VALUES ($1, $2, $3, $4, '', '/assets/images/party-announcement.webp',
         $5, $6, $7, $8, $9, $10, $11, $12, $13, $14, '/assets/images/president-profile.webp', $15)
       ON CONFLICT (locale) DO UPDATE SET
         about_title = CASE WHEN page_content.about_title IN ('हमारा उद्देश्य', 'Our purpose') THEN EXCLUDED.about_title ELSE page_content.about_title END,
         about_text = CASE WHEN page_content.about_title IN ('हमारा उद्देश्य', 'Our purpose') THEN EXCLUDED.about_text ELSE page_content.about_text END,
         join_title = CASE WHEN page_content.join_title IN ('जनभागीदारी से बदलाव', 'Change through participation') THEN EXCLUDED.join_title ELSE page_content.join_title END,
         join_text = CASE WHEN page_content.join_title IN ('जनभागीदारी से बदलाव', 'Change through participation') THEN EXCLUDED.join_text ELSE page_content.join_text END,
         history_image = CASE WHEN page_content.history_image = '' THEN EXCLUDED.history_image ELSE page_content.history_image END,
         history_title = CASE WHEN page_content.history_title = '' THEN EXCLUDED.history_title ELSE page_content.history_title END,
         history_text = CASE WHEN page_content.history_text = '' THEN EXCLUDED.history_text ELSE page_content.history_text END,
         commitments_text = CASE WHEN page_content.commitments_text = '' THEN EXCLUDED.commitments_text ELSE page_content.commitments_text END,
         ideology_text = CASE WHEN page_content.ideology_text = '' THEN EXCLUDED.ideology_text ELSE page_content.ideology_text END,
         message_text = CASE WHEN page_content.message_text = '' THEN EXCLUDED.message_text ELSE page_content.message_text END,
         president_title = CASE WHEN page_content.president_title = '' THEN EXCLUDED.president_title ELSE page_content.president_title END,
         president_image = CASE WHEN page_content.president_image = '' THEN EXCLUDED.president_image ELSE page_content.president_image END,
         president_text = CASE WHEN page_content.president_text = '' THEN EXCLUDED.president_text ELSE page_content.president_text END`,
      [
        page.locale,
        page.hero_title,
        page.hero_text,
        page.hero_cta,
        page.about_title,
        page.about_text,
        page.commitments_text,
        page.ideology_text,
        page.message_text,
        page.history_title,
        page.history_text,
        page.join_title,
        page.join_text,
        page.president_title,
        page.president_text,
      ],
    );
  }

  const slideCount = await pool.query("SELECT COUNT(*)::int AS count FROM homepage_slides");
  if (slideCount.rows[0].count === 0) {
    const slides = [
      {
        image: "/assets/images/home-slide-1.webp",
        fit: "contain",
        hiTitle: "भारतीय राष्ट्रीय लोकतांत्रिक जनता पार्टी",
        hiCaption: "समृद्ध भारत, सशक्त किसान और शक्तिशाली युवा।",
        enTitle: "Bharatiya Rashtriya Loktantrik Janata Party",
        enCaption: "A prosperous India, empowered farmers and confident young people.",
      },
      {
        image: "/assets/images/home-slide-2.webp",
        fit: "cover",
        hiTitle: "जनता की आवाज़, लोकतंत्र का विश्वास",
        hiCaption: "जनता की पार्टी, जनता के साथ।",
        enTitle: "The people's voice. Democracy's promise.",
        enCaption: "A people's party, standing with the people.",
      },
      {
        image: "/assets/images/home-slide-3.webp",
        fit: "cover",
        hiTitle: "पटना में पार्टी गठन की घोषणा",
        hiCaption: "भारतीय राष्ट्रीय लोकतांत्रिक जनता पार्टी का शुभारंभ।",
        enTitle: "Party announced in Patna",
        enCaption: "The launch of the Bharatiya Rashtriya Loktantrik Janata Party.",
      },
      {
        image: "/assets/images/home-slide-4.webp",
        fit: "cover",
        hiTitle: "लोकतंत्र और जनभागीदारी",
        hiCaption: "जनसेवा के संकल्प के साथ एक नई शुरुआत।",
        enTitle: "Democracy through participation",
        enCaption: "A new beginning with a commitment to public service.",
      },
      {
        image: "/assets/images/home-slide-5.webp",
        fit: "cover",
        hiTitle: "बदलेगा भारत, बदलेगी राजनीति",
        hiCaption: "जन-जन की भागीदारी से बनेगा नया भारत।",
        enTitle: "India will change. Politics will change.",
        enCaption: "Building a new India through everyone's participation.",
      },
    ];

    for (const [index, slide] of slides.entries()) {
      for (const localized of [
        { locale: "hi", title: slide.hiTitle, caption: slide.hiCaption },
        { locale: "en", title: slide.enTitle, caption: slide.enCaption },
      ]) {
        await pool.query(
          `INSERT INTO homepage_slides (locale,title,caption,image_url,image_fit,position,published)
           VALUES ($1,$2,$3,$4,$5,$6,TRUE)`,
          [
            localized.locale,
            localized.title,
            localized.caption,
            slide.image,
            slide.fit,
            index + 1,
          ],
        );
      }
    }
  }

  const adminEmail = process.env.ADMIN_EMAIL?.trim().toLowerCase();
  const adminPassword = process.env.ADMIN_PASSWORD;
  const existingAdmin = await pool.query("SELECT id FROM admins LIMIT 1");

  if (existingAdmin.rowCount === 0) {
    if (!adminEmail || !adminPassword || adminPassword.length < 14) {
      throw new Error(
        "Set ADMIN_EMAIL and an ADMIN_PASSWORD of at least 14 characters before first startup.",
      );
    }

    const passwordHash = await bcrypt.hash(adminPassword, 12);
    await pool.query(
      "INSERT INTO admins (email, password_hash) VALUES ($1, $2)",
      [adminEmail, passwordHash],
    );
    console.info(`Created initial administrator account for ${adminEmail}.`);
  }
}
