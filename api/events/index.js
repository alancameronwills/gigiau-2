const { escapeHtml, decodeEntities, escapeRegex } = require('../SharedCode/security.js');

const DMhmformat = { weekday: "short", day: "numeric", month: "short", hour: "2-digit", minute: "2-digit", timeZone: "Europe/London" };
const DMYformat = { weekday: "short", day: "numeric", month: "short", year: "numeric" };
const DMYhmformat = { weekday: "long", day: "numeric", month: "short", year: "numeric", hour: "2-digit", minute: "2-digit", timeZone: "Europe/London" };

function attr(s, cls) {
    // Security: Escape regex special characters to prevent regex injection
    const safeCls = escapeRegex(cls);
    return s.match(new RegExp(`<div[^>]+class=['"]${safeCls}['"].*?>(.*?)</div>`, "s"))?.[1]?.replace(/<div.*?>/, "") || "";
}

function m(source, reg, ix = 1) {
    return (source?.match(reg)?.[ix] || "").trim();
}

function datex(dateString) {
    return dateString.trim().replace(/^[A-Z][a-z]+ +/, "").replace(/st|nd|rd|th|at/, "").replace(/\s+/sg, " ").trim();
}

function londonTime(str) {
    // Parse a naive datetime string (e.g. "2026-03-28T19:30") as Europe/London local time.
    // new Date(str) is system-timezone-dependent; AWS Lambda runs UTC so BST events come out 1h late.
    const approx = new Date(str + "Z");
    const lonStr = approx.toLocaleString("sv", { timeZone: "Europe/London" });
    const offset = new Date(lonStr.replace(" ", "T") + "Z") - approx;
    return new Date(approx - offset);
}

function sl(en, cy) {
    // Security: Escape HTML to prevent XSS attacks
    // Decode first: sources such as WordPress supply "&#8217;" etc, which would otherwise be double-escaped
    const clean = s => escapeHtml(decodeEntities(s));
    return `<span class='en'>${clean(en)}</span><span class='cy'>${clean(cy)}</span>`;
}

function stripText(s) {
    return s.replace(/https:\/\/[-a-z0-9+_?=&#%\/.:]* */gi, " ")
        .replace(/&nbsp;/g, " ")
        .replace(/<\/p>|<\/div>|<\/li>|<br.*?>/sg, "¬¬¬")
        .replace(/<.*?>/sg, " ")
        .replace(/[\s\n]+/sg, " ")
        .replace(/  +/g, " ")
        .replace(/¬¬[¬ ]+/sg, " ¬ ")
        .trim();
}

async function getDescriptionsX(r, re) {
    await Promise.all(r.map(async ri => {
        try {
            let eventText = await ftext(ri.url);
            let description = m(eventText, re);
            ri.text = stripText(description);
        } catch (e) { }
    }))
}

async function getEventDetails(r, extract) {
    await Promise.all(r.map(async ri => {
        try {
            let eventPage = await ftext(ri.url);
            extract(ri, eventPage);
        } catch (e) { }
    }));
}

async function getDescriptions(r, regex) {
    await getEventDetails(r, (ri, eventPage) => {
        let description = m(eventPage, regex);
        ri.text = stripText(description);
    })
}

function langSplit(s) {
    // Separator is "|" or "¬", the latter sometimes arriving as a character reference
    let splits = s?.split(/ *(?:\||¬|&#172;|&#[xX][aA][cC];|&not;) */) || [""];
    if (splits.length > 1) return sl(splits[0], splits[1]);
    else return s;
}

/** Initially for Cellar Bar */
class DateExtractor {
    constructor() {
        this.months = ["january", "february", "march", "april", "may", "june", "july",
            "august", "september", "october", "november", "december"];
        this.year = "2026";
    }
    extract(s) {
        const nodots = s.replaceAll('.', "").toLocaleLowerCase();
        const time = nodots.match(/[0-9:]+(?:a|pm)/)?.[0] || "";
        const xTime = time ? nodots.replace(time, "") : nodots;
        const daysIt = Array.from(xTime.matchAll(/[0-9]+(?:st|nd|th)/g)).map(d => d[0]);
        let days = daysIt.map(d => d.replace(/[a-z]+/, ""));
        let month = 0;
        for (let m in this.months) {
            if (xTime.indexOf(this.months[m]) >= 0) {
                month = (1 * m) + 1; break;
            }
        }
        if (!month) {
            for (let m in this.months) {
                if (xTime.indexOf(this.months[m].substring(0, 3)) >= 0) {
                    month = (1 * m) + 1; break;
                }
            }
        }
        let foundyear = xTime.match(/20[2,3][0-9]/)?.[0] || "";
        if (foundyear) this.year = foundyear;
        const dtStart = `${this.year}-${month}-${days[0]}`;
        const dtEnd = days.length < 2 ? dtStart :
            `${this.year}-${month}-${days[days.length - 1]}`;
        return { dtStart, dtEnd, time };
    }
}

async function ftext(url, sendHeaders = false) {
    let headers = !sendHeaders ? null : {
        "Accept": "text/html,application/xhtml+xml,application/xml;q=0.9,image/avif,image/webp,image/apng,*/*;q=0.8,application/signed-exchange;v=b3;q=0.7",
        "Accept-Encoding": "gzip, deflate, br, zstd",
        "Accept-Language": "en-GB,en;q=0.9",
        "Cache-Control": "no-cache",
        "Pragma": "no-cache",
        "Priority": "u=0,i",
        "Sec-Ch-Ua": '"Chromium";v="134", "Not:A-Brand";v="24", "Google Chrome";v="134"',
        "Sec-Ch-Ua-Mobile": "?0",
        "Sec-Ch-Ua-Platform": "Windows",
        "Sec-Fetch-Dest": "document",
        "Sec-Fetch-Site": "none",
        "Sec-Fetch-User": "?1",
        "Upgrade-Insecure-Requests": 1,
        "User-Agent": "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/134.0.0.0 Safari/537.36"
    }
    return await fetch(url, headers).then(r => r.text()).catch(e => "");
}

let handlers = [];

// Facebook Pages handler - aggregates events from all connected Facebook pages
(handlers["facebook"] = async () => {
    try {
        const { fetchFacebookEvents } = require('../SharedCode/facebookEvents.js');
        return await fetchFacebookEvents();
    } catch (e) {
        console.error('[FB] Handler error:', e);
        return [];
    }
}).friendly = "Facebook Pages";

(handlers["folkfest"] = async () => {
    let events = ["22 May 2026", "23 May 2026", "24 May 2026", "25 May 2026"].map(date => {
        return {
            title: sl("Fishguard Folk Festival", "Gŵyl Werin Abergwaun"),
            text: "Mainly free acts, walks, workshops, sessions",
            image: "https://static.wixstatic.com/media/2943ab_aed9e87fe2684f4cb7831a31f0bfac95~mv2.png",
            url: "https://www.fishfolkfest.co.uk/",
            venue: sl("Fishguard", "Abergwaun"),
            date: date,
            category: "live",
            dt: new Date(date).valueOf()
        };
    });
    /*
    events.push({
        title: "Ríoghnach Connolly with/gydaf John Ellis",
        text: "Fishguard Folk Festival presents Ríoghnach Connolly RTE 1 folk Singer of the Year 2025 (Ireland). BBC Radio 2 Folk Singer of the Year 2017.",
        image: "https://static.wixstatic.com/media/2943ab_19dea7936d2a4e9394ba9af872356873~mv2.jpeg/v1/crop/x_0,y_0,w_858,h_857/fill/w_402,h_402,al_c,q_80,usm_0.66_1.00_0.01,enc_avif,quality_auto/rioghnach2.jpeg",
        url: "https://www.eventbrite.com/e/rioghnach-connolly-withgydaf-john-ellis-support-tickets-1094500443289?aff=ebdsshios",
        venue: "Capel Bethel, Fishguard",
        category: "live",
        date: "Friday 23 May 2025 7:30pm",
        dt: new Date("2025-05-23 19:30").valueOf()
    });
    */
    return events;
}).friendly = "Fishguard Folk";

/*
(handlers["othervoices"] = async () => {
    let events = ["29 October 2026", "30 October 2026", "31 October 2026"].map(date => {
        return {
            title: sl("Other Voices", "Lleisiau Eraill"),
            text: "Fills the town with incredible music and inspiring conversations. Buy tickets now for the Music Trail.",
            image: "https://cdn.prod.website-files.com/6086b948a54f081798acf981/6086bcfc0897470cb2ea3bfb_OV-logo.png",
            url: "https://www.othervoices.ie/",
            venue: sl("Cardigan", "Aberteifi"),
            date: date,
            category: "live",
            dt: new Date(date).valueOf()
        };
    });
    return events;
}).friendly = "Other Voices";
*/


(handlers["ceridwen"] = async () => {
    let eventsPage = await ftext("https://ceridwencentre.co.uk/events-2/");
    let article = m(eventsPage, /<div[^>]*main-content.*?(<article.*?<\/article>)/s);
    let eventsList = article.split(/<div[^>]*mep_event_list_item/s);
    let r = [];
    eventsList.forEach(ev => {
        try {
            let ri = {};
            ri.title = m(ev, /<h2.*?>(.*?)<\/h2>/s);
            ri.url = m(ev, /href="(.*?)"/s);
            ri.date = stripText(m(ev, /<span[^>]*list_date.*?>(.*?)<\/span>/s));
            ri.dt = new Date(ri.date).valueOf();
            ri.venue = m(ev, /<span[^>]*_location.*?>(.*?)<\/span>/s);
            if (ri.venue.match(/ceridwen centre/i)) ri.venue = "Ceridwen Centre, Llandysul";
            ri.image = m(ev, /data-bg-image="(.*?)"/s);
            ri.type = "live";
            if (ri.dt) r.push(ri);
        } catch (e) { console.log(e.toString()); }
    });
    await getEventDetails(r, (ri, eventPage) => {
        ri.image = m(eventPage, /<script[^>]*application\/ld\+json.*?>.*?"image":.*?(https:[^"']*)/s);
        ri.text = stripText(m(eventPage, /<div[^>]*_details_content.*?>(.*?<\/div>.*?)(?:<div |<h)/s));
    });
    return r;
}).friendly = "Ceridwen Centre";


(handlers["cardicastle"] = async () => {
    let ticketPage = await ftext("https://cardigancastle.com/shop/tickets/");
    let eventsRaw = ticketPage.match(/<div\s+class="item.*?<\/div>/gs);
    let r = [];
    eventsRaw.forEach(ev => {
        try {
            let date = m(ev, /<p>(.*?)<\/p>/s).
                replace(/([0-9])st|nd|rd|th/, "$1").
                replace(/\sat\s/, " ").
                replace(/-.*/, "");
            let dt = new Date(date).valueOf();
            let ri = {
                title: m(ev, /<h3>(.*?)<\/h3>/s),
                image: m(ev, /src="(.*?)"/s),
                url: m(ev, /href="(.*?)"/s),
                category: "live",
                venue: sl("Cardigan Castle", "Castell Aberteifi"),
                text: m(ev, /<\/h3>.*<p>(.*?)<\/p>/s),
                date: date,
                dt: dt
            };
            if (dt) {
                r.push(ri);
            } else {
                console.log(ri)
            }
        } catch (e) { console.log(e.toString()) }
    });
    return r;
}).friendly = "Cardigan Castle";


(handlers["bluestone"] = async () => {
    try {
        let source = await ftext("https://www.bluestonebrewing.co.uk/collections/events/", true);
        let products = source.match(/<product-card.*?<\/product-card>/gs) || [];
        let r = products.map(product => {
            let title = m(product, /<product-card-title>(.*?)</s);
            let dateString = datex(m(product, /<p>(.*?)<\/p>/s));
            return {
                image: m(product, /<img[^>]*src="(.*?)"/s)?.replace(/\?.*/, "") || "",
                title: title,
                url: "https://www.bluestonebrewing.co.uk" + m(product, /href="(.*?)"/s),
                venue: "Bluestone Brewing",
                category: title.toLowerCase().indexOf("quiz") < 0 ? "live" : "quiz",
                text: "",
                date: dateString,
                dt: new Date(dateString.replace(/at.*/, "")).valueOf() || 0
            }
        });
        await getDescriptions(r, /<div\s+class=[^>]*-description.*?>(.*?)<\/div>/s);
        return r.filter(r => r.dt);
    } catch (e) { return { e: e.toString() } }
}).friendly = "Bluestone Brewing";

/*
(handlers["ffm"] = async () => {
    let r = [];
    try {
        let source = await ftext("https://www.fishguardmusicfestival.com/programme2026");
        let divs = source.match(/<div[^>]*>([^<]|<(?!div))*?<\/div>/sg);
        let columnStrings = divs.filter(d => (d.match(/<\/p>/g)?.length || 0) > 10);
        let columns = columnStrings.map(cs => cs.match(/.*?(<br[^>]*>|<\/p>)/gs));
        let dates = columns[0].map(c0 => c0.replace(/<.*?>/gs, "").trim());
        let shows = columns[1].map(c1 => c1.replace(/<.*?>/gs, "").trim());
        let urls = columns[1].map(c2 => m(c2, /href="(.*?)"/).trim());
        let venues = columns[2].map(c3 => c3.replace(/<.*?>/gs, "").trim());
        for (let i = 0; i < dates.length; i++) {
            let d = dates[i] + " 2026";  // <<<<<<< YEAR
            let ri = {
                title: shows[i],
                venue: venues[i],
                text: "",
                url: urls[i],
                image: "https://cdn.ticketsource.com/images/promoter/banner/03531-17138624187415-s.png",
                date: d,
                dt: new Date(d).valueOf() || 0,
                category: "live"
            };
            r.push(ri);
        }
    } catch (e) { r.push({ e: e.toString() }); }
    return r;
}).friendly = "Fishguard Festival";
*/


(handlers["ffm"] = async () => {
    let r = [];
    try {
        const ffm = [
            ["Fri 17 July 2026", "Welsh National Opera Orchestra", "St Davids Cathedral", "7:30 £30-£20/free", "", "https://static.wixstatic.com/media/fe1a62_be8d941cbda041ef814b84d1b4525a2d~mv2.jpg/v1/fill/w_631%2Ch_400%2Cal_c%2Cq_80%2Cusm_0.66_1.00_0.01%2Cenc_avif%2Cquality_auto/Programme%20WNO_edited.jpg", "https://www.fishguardmusicfestival.com/wno"],
            ["Sat 18 July 2026", "She'Koyokh", "Letterston Memorial Hall", "7:30 £18/free", "Klezmer and traditional music from the Balkans, Turkey and beyond", "https://static.wixstatic.com/media/fe1a62_9fc26fbf9db9421c957bef3ac113c1e5~mv2.jpg/v1/crop/x_0%2Cy_1181%2Cw_2002%2Ch_1520/fill/w_493%2Ch_377%2Cal_c%2Cq_80%2Cusm_0.66_1.00_0.01%2Cenc_avif%2Cquality_auto/She'Koyokh%207%20(credit%20Savannah%20Photograph.jpg", "https://www.fishguardmusicfestival.com/shekoyokh"],
            ["Sun 19 July 2026", "She'Koyokh on the Quay", "Lower Town Quay", "8:30am Free", "Early morning performance beside Fishguard's old harbour", "https://static.wixstatic.com/media/fe1a62_53003af8024d4f859dbd2bc288490cdc~mv2.jpg/v1/crop/x_588%2Cy_0%2Cw_4571%2Ch_1144/fill/w_715%2Ch_179%2Cal_c%2Cq_80%2Cusm_0.66_1.00_0.01%2Cenc_avif%2Cquality_auto/IMG_7360%20-%20Version%202_JPG.jpg", "https://www.fishguardmusicfestival.com/shekoyokh-on-the-quay"],
            ["Sun 19 July 2026", "Morgan Szymanski (guitar)", "Mathry Church", "2pm £18/free", "Guitar soloist", "https://static.wixstatic.com/media/fe1a62_e0b78d779b2c4cc990dc16e6bb5a2d2d~mv2.jpg/v1/fill/w_1356%2Ch_775%2Cal_c%2Cq_85%2Cusm_0.66_1.00_0.01%2Cenc_avif%2Cquality_auto/fe1a62_e0b78d779b2c4cc990dc16e6bb5a2d2d~mv2.jpg", "https://www.fishguardmusicfestival.com/morgan-szymanski"],
            ["Mon 20 July 2026", "Sacconi Quartet and Steffan Morris (cello)", "Bethel Church - Fishguard", "7:30 £20/free", "Rachmaninov, Arensky, Schubert", "https://static.wixstatic.com/media/fe1a62_aadab5f5c1d8423496f4646298682311~mv2.jpg/v1/crop/x_1265%2Cy_0%2Cw_3745%2Ch_2400/fill/w_983%2Ch_630%2Cal_c%2Cq_85%2Cusm_0.66_1.00_0.01%2Cenc_avif%2Cquality_auto/Sacconi%20%2B%20Steffan%202.jpg", "https://www.fishguardmusicfestival.com/sacconi-quintet"],
            ["Tue 21 July 2026", "Sacconi Quartet", "St Mary's Church - Haverfordwest", "7:30 £20/free", "Mozart, Waley-Cohen, Smetana", "https://static.wixstatic.com/media/fe1a62_bd31eaf1eecf4df3898d03b1dcbfee52~mv2.jpg/v1/fill/w_1471%2Ch_784%2Cal_c%2Cq_85%2Cusm_0.66_1.00_0.01%2Cenc_avif%2Cquality_auto/Programme%20Sacconi_edited.jpg", "https://www.fishguardmusicfestival.com/sacconi-quartet"],
            ["Wed 22 July 2026", "Fenella Humphreys (violin),  Cara Berridge (cello)", "Bethel Church - Fishguard", "7:30 £20/free", "Bártok, Godard, Bach, Sibelius, Ravel", "https://static.wixstatic.com/media/fe1a62_6f9bef4c784e44199abfd463f4daaa03~mv2.jpg/v1/fill/w_987%2Ch_626%2Cal_c%2Cq_85%2Cusm_0.66_1.00_0.01%2Cenc_avif%2Cquality_auto/fe1a62_6f9bef4c784e44199abfd463f4daaa03~mv2.jpg", "https://www.fishguardmusicfestival.com/humphreys-berridge"],
            ["Thu 23 July 2026", "'A Welsh Tapestry' in words and music", "Theatr Gwaun - Fishguard", "7:30 £18/free", "Music and Poetry", "https://static.wixstatic.com/media/fe1a62_6fa23441562e40fb8635b57c1d302a50~mv2.jpg/v1/fill/w_1171,h_657,al_c,q_85,usm_0.66_1.00_0.01,enc_avif,quality_auto/rwcmd%20brochure%202.jpg", "https://www.fishguardmusicfestival.com/rwcmd"],
            ["Fri 24 July 2026", "Film: 'Fires of the Moon'", "Theatr Gwaun - Fishguard", "7pm £7/free", "Filmed entirely in Wales, and based on scenes from Caradog Pritchard's Welsh language novel 'Un Nos Ola Leuad', 'Fires of the Moon' combines hauntingly beautiful music with exquisite cinematic story-telling. It is a unique blend of opera and cinema with music by renowned composer Gareth Glyn, played by the Orchestra of Welsh National Opera.", "https://static.wixstatic.com/media/fe1a62_40febba4cc054e44b20300e30182d3bd~mv2.webp/v1/fill/w_1426%2Ch_787%2Cal_c%2Cq_85%2Cusm_0.66_1.00_0.01%2Cenc_avif%2Cquality_auto/Fires-of-the-Moon-scaled_jpg.webp", "https://www.fishguardmusicfestival.com/fires-of-the-moon"],
            //["Fri 24 July 2026", "La Traviata", "Neuadd y Dderwen - Rhosygilwen", "", "", "", ""],
            ["Sat 25 July 2026", "Caritas Consort", "St Mary's Church - Haverfordwest", "7:30 £10/free", "Proceeds to Paul Sartori Foundation.", "https://static.wixstatic.com/media/fe1a62_408a3f43c72b46a4aec482cdb246df7c~mv2.jpg/v1/fill/w_1036%2Ch_592%2Cal_c%2Cq_85%2Cusm_0.66_1.00_0.01%2Cenc_avif%2Cquality_auto/Caritas%20website.jpg", "https://www.fishguardmusicfestival.com/caritas"],
            //["Sat 25 July 2026", "La Traviata", "Neuadd y Dderwen - Rhosygilwen", "", "", "", ""],
            ["Sun 26 July 2026", "The O'Neills in Conversation", "Twr y Felin - St Davids", "2pm £15/free", "Dennis, Patricia and Doreen O'Neill", "https://static.wixstatic.com/media/fe1a62_e222fbc093b9411c9ee8bfaa831371da~mv2.jpg/v1/fill/w_1076%2Ch_614%2Cal_c%2Cq_85%2Cusm_0.66_1.00_0.01%2Cenc_avif%2Cquality_auto/O'Neills.jpg", "https://www.fishguardmusicfestival.com/dennis-oneill"],
            //["Sun 26 July 2026", "La Traviata", "Neuadd y Dderwen - Rhosygilwen", "", "", "", ""],
            ["Sun 26 July 2026", "Young Music Makers of Dyfed", "Newport Memorial Hall", "6pm £10/free", "", "https://static.wixstatic.com/media/fe1a62_46c9237c05694453948dbb9bc31db84c~mv2.jpg/v1/fill/w_1034%2Ch_791%2Cal_c%2Cq_85%2Cusm_0.66_1.00_0.01%2Cenc_avif%2Cquality_auto/fe1a62_46c9237c05694453948dbb9bc31db84c~mv2.jpg", "https://www.fishguardmusicfestival.com/ymmd"],
            ["Mon 27 July 2026", "Mererid Hopwood", "St Mary's Church - Fishguard", "2pm £15/free", "", "https://static.wixstatic.com/media/fe1a62_6f7918292fae415d926a83665cb829ed~mv2.jpg/v1/fill/w_1034%2Ch_798%2Cal_c%2Cq_85%2Cusm_0.66_1.00_0.01%2Cenc_avif%2Cquality_auto/fe1a62_6f7918292fae415d926a83665cb829ed~mv2.jpg", "https://www.fishguardmusicfestival.com/mererid-hopwood"],
            ["Mon 27 July 2026", "Pedair", "Theatr Gwaun - Fishguard", "7:30 £20/free", "Traditional material with new arrangements on harps, guitars, piano and accordion", "https://static.wixstatic.com/media/fe1a62_7e356e77b5e84b3389e1768e1ee02cb2~mv2.jpg/v1/fill/w_1426%2Ch_787%2Cal_c%2Cq_85%2Cusm_0.66_1.00_0.01%2Cenc_avif%2Cquality_auto/Website%20Pedair_edited.jpg", "https://www.fishguardmusicfestival.com/pedair"],
            ["Tue 28 July 2026", "Saints and Stones Tour", "Fishguard Bus Station", "10am-2pm £20/free", "Rev. Richard Davies leads a tour of four of North Pembrokeshire’s many fascinating churches and chapels. Richard will introduce you to its history as a religious site and its place in the story of the area. Musicians will perform as you explore the interiors of the buildings and their surroundings.", "https://static.wixstatic.com/media/fe1a62_e3a77117795541e9a6681a0e650c1c0e~mv2.jpg/v1/fill/w_1462%2Ch_784%2Cal_c%2Cq_85%2Cusm_0.66_1.00_0.01%2Cenc_avif%2Cquality_auto/Website%20Saints%20and%20Stones.jpg", "https://www.fishguardmusicfestival.com/saints-and-stones"],
            ["Tue 28 July 2026", "Catrin Finch (harp)", "Bethel Church - Fishguard", "7:30 £20/free", "The most gifted classical harp virtuoso of her generation.", "https://static.wixstatic.com/media/fe1a62_42099a4aa8224e62abaeb1c984e87439~mv2.jpeg/v1/fill/w_1082%2Ch_800%2Cal_c%2Cq_85%2Cusm_0.66_1.00_0.01%2Cenc_avif%2Cquality_auto/fe1a62_42099a4aa8224e62abaeb1c984e87439~mv2.jpeg", "https://www.fishguardmusicfestival.com/catrin-finch"],
            ["Wed 29 July 2026​", "WNO Chamber Ensemble", "Neuadd y Dderwen - Rhosygilwen", "7:30 £20/free", "Directed by David Adams", "https://static.wixstatic.com/media/fe1a62_646b5a71961b420fa8a4baec5a0600d0~mv2.jpg/v1/fill/w_600,h_342,al_c,q_80,usm_0.66_1.00_0.01,enc_avif,quality_auto/fe1a62_646b5a71961b420fa8a4baec5a0600d0~mv2.jpg", "https://rhosygilwen.co.uk/full-program/"],
            ["Thu 30 July 2026", "London Tango Quintet", "Neuadd y Dderwen - Rhosygilwen", "7:30pm £20/free", "A unique group of five internationally acclaimed musicians performing tango music at the highest level.  The result is an energetic, inspiring and thoroughly enjoyable concert of relaxed virtuosity.​", "https://static.wixstatic.com/media/fe1a62_55317aed616f4cd4891537b5bcf471e6~mv2.jpg/v1/crop/x_0,y_0,w_3000,h_1856/fill/w_582,h_360,al_c,q_80,usm_0.66_1.00_0.01,enc_avif,quality_auto/Programme%20LTQ_edited.jpg", "https://www.fishguardmusicfestival.com/ltq"],
            ["Fri 31 July 2026", "National Youth Orchestra of Wales", "St Davids Cathedral", "7:30 £20-£12/free", "Rimksy-Korsakov, Respighi, Mussorgsky", "https://static.wixstatic.com/media/fe1a62_8af2127aff0f48a1ad4891c7fe55b514~mv2.jpg/v1/fill/w_1373%2Ch_782%2Cal_c%2Cq_85%2Cusm_0.66_1.00_0.01%2Cenc_avif%2Cquality_auto/fe1a62_8af2127aff0f48a1ad4891c7fe55b514~mv2.jpg", "https://www.fishguardmusicfestival.com/nyow"],
        ];
        ffm.forEach(s => {
            let ri = {
                date: s[0],
                dt: new Date(s[0]).valueOf(),
                title: s[1],
                venue: s[2],
                subtitle: s[3],
                text: s[4],
                image: s[5],
                url: s[6]
            };
            if (ri.dt) r.push(ri);
        })
    } catch (e) { r.push({ e: e.toString() }); }
    return r;
}).friendly = "Fishguard Festival";

/*
(handlers["filmonsunday"] = async () => {
    let r = [];
    let extract = body => {
        console.log("FilmonSunday: ", body.substring(0, 80));
        let events = body.split(/jet-listing-grid__item.*?>/);
        console.log("Filmonsunday: ", events.length, events[0].substring(0, 80));
        events.forEach(event => {
            try {
                let ri = {};
                ri.image = m(event, /src="(https:.*?)"/s);
                ri.title = m(event, /elementor-heading-title.*?>(.*?)<\/div>/s);
                ri.date = m(event, /jet-listing-dynamic-field__content.*?>(.*?)<\/div>/s);
                ri.dt = new Date(datex(ri.date)).valueOf();
                ri.category = "film";
                ri.url = m(event, /href="(https:\/\/filmon.*?)"/s) || "https:/filmonsunday.co.uk";
                ri.venue = "Templeton Village Hall";
                r.push(ri);
            }
            catch { }
        });
    }
    
    try {
        let sourceUrl = "https://filmonsunday.co.uk";
        let source = await ftext(sourceUrl);
        let eventSection = m(source, /<body(.*)/s);
        extract(eventSection);
    
        // Load more 
        //console.log(source);
        let lmItems = m(source, /loadMoreItems:(.*?)\]\]\]/s);
        let lm = {
            data: [...lmItems.matchAll(/\[([0-9]+)/g)].map(x => `data%5B%5D=${x[1]}`).join('&'),
            token: m(source, /loadMoreAjaxToken: *"(.*?)"/),
            url: m(source, /loadMoreAjaxUrl: *"(.*)"/),
            action: m(source, /loadMoreAjaxAction: *"(.*)"/),
            gridId: m(source, /gridID: *([0-9]+)/)
        }
        //console.log(JSON.stringify(lm));
        if (lm.action && lm.token) {
            let payLoad = `action=${lm.action}&client_action=load_more_items&token=${lm.token}&${lm.data}&gridid=${lm.gridId}`;
            //console.log(payLoad);
            let more = await fetch(lm.url, {
                method: "POST",
                headers: { "Content-Type": "application/x-www-form-urlencoded; charset=UTF-8" },
                body: payLoad
            }).then(r => r.json());
            //console.log(more);
            if (more.data) {
                extract(more.data);
            }
        }
            
    } catch (e) { r.push({ e: e.toString() }); console.log(e); }
    
    return r;
}).friendly = "Film On Sunday";
*/


(handlers["narberthjazz"] = async () => {
    let r = [];
    try {
        let root = "https://narberthjazz.wales";
        let source = await ftext(root + "/events");
        let eventsText = m(source, /<script [^>]*type="application[^>]*json".*?>(.*?)<\/script>/s);
        let events = JSON.parse(eventsText);
        r = events.filter(event => event["@type"] == "Event" && event["name"].indexOf("Membership") < 0)
            .map(event => {
                return {
                    title: event.name,
                    text: event.description.replace(/&lt;.*?&gt;/g, " ").replace(/\\./g, " ").trim(),
                    url: event.url,
                    category: "live",
                    date: event.startDate?.substring(0, 16).replace("T", " "),
                    dt: new Date(event.startDate).valueOf() || 0,
                    venue: `${event.location?.name || "Plas Hotel"} ${event.location?.addressLocality || "Narberth"}`,
                    image: "https://narberthjazz.wales/wp-content/uploads/2022/11/cropped-header-new-mobile-jpg-768x221.jpg"
                }
            }
            );
    } catch (e) { return { e: e.toString() } }

    // Get images from separate event pages
    await getEventDetails(r, (ri, eventPage) => {
        let content = m(eventPage, /<div[^>]*tribe-events-single-event-description.*?>(.*?)<\/div>/s);
        let img = m(content, /<img(.*?)>/s);
        let src = m(img, /src=['"](.*?)['"]/s);
        if (src) {
            ri.image = src;
        }
    });
    /*
    await Promise.all(r.map(async ri => {
        try {
            //console.log("event: " + ri.title);
            let eventFile = await ftext(ri.url);
            let content = m(eventFile, /<div[^>]*tribe-events-single-event-description.*?>(.*?)<\/div>/s);
            //console.log(content);
            let img = m(content, /<img(.*?)>/s);
            let src = m(img, /src=['"](.*?)['"]/s);
            //console.log(`${eventFile.length} ${content.length}  ${img}   === ${src}`);
            if (src) {
                ri.image = src;
            }
        } catch (e) {
            //console.log(e);
        }
    }));
    */
    return r;
}).friendly = "Narberth Jazz";

(handlers["queens"] = async () => {
    let r = [];
    try {
        let root = "https://thequeenshall.org.uk";
        let source = await ftext(root + "/whats-on/all-events");
        let eventSection = m(source, /<div class="main-area.*?>(.*)/s).replace(/<div class="noPrint/, "");
        let events = eventSection.match(/<article.*?>.*?<\/article>/gs);
        events.forEach(event => {
            if (event.match(/badge-event-bocs-music-bar|badge-event-films|badge-event-market/)) {
                let ri = {};
                ri.url = m(event, /href="(.*?)"/);
                ri.image = m(event, /src="(.*?)"/);
                ri.title = m(event, /<[^>]+event-title.*?>(.*?)</s);
                ri.date = m(event, /<[^>]+event-date.*?>(.*?)</s);
                ri.dt = new Date(ri.date.replace(",", "")).valueOf() || 0;
                ri.text = "";
                ri.venue = "Queens Hall Narberth";
                ri.category = (event.match(/badge-event-films/) ? "film" : "live");
                r.push(ri);
            }
        });
        await getDescriptions(r, /<div[^>]*event-description.*?<div.*?>(.*?)<\/div>/s);
    } catch (e) { return { e: e.toString() }; }
    return r;
}).friendly = "Queens Theatre";

(handlers["cellar"] = async () => {
    let datex = new DateExtractor();
    let r = [];

    try {
        let root = "https://thecellarcardigan.bandcamp.com";
        let source = await ftext(root + "/merch");

        let eventList = m(source, /<ol [^>]*id="merch-grid".*?>(.*?)<\/ol>/s);

        let events = eventList.match(/<li.*?>(.*?)<\/li>/sg);

        events.forEach(event => {
            let ri = {};
            ri.url = root + m(event, /href="(.*?)"/s);
            ri.image = m(event, /<img.*?data-original="(.*?)"/) || m(event, /<img.*?src="(.*?)"/);
            const titleLine = m(event, /<p class="title">(.*?)<\/p>/s);
            ri.title = (m(titleLine, /^(.*)[-<]/s) || m(titleLine, /^(.*?)[A-Z][a-z]+day/s) || titleLine).trim();
            let { dtStart, dtEnd, time } = datex.extract(titleLine);
            ri.date = dtStart + (dtEnd != dtStart ? " - " + dtEnd : "") + " " + time;
            ri.dt = new Date(dtStart)?.valueOf() || 0;
            ri.venue = sl("Cellar Cardigan", "Selar Aberteifi");
            ri.text = "";
            ri.price = m(event, /<span class="price">(.*?)<\/span>/s);
            ri.category = "live";
            if (ri.dt) {
                r.push(ri);
            }
        })

    } catch (e) {
        r.push({ e: e.toString() });
    }

    return r;
}).friendly = "Cellar Bar";

(handlers["aberjazz"] = async () => {
    let source = await ftext("https://aberjazz.com/en/html/Tickets.html");
    let eventList = m(source, /class="main".*?<\/table>.*?<table .*?>(.*?)<\/table>/s);
    let rows = eventList.match(/<tr>(.*?)<\/tr>/sg);
    let cyear = new Date().getFullYear();
    let cdate = 0;
    let venue = "";
    let dateString = "";
    let skip = false;
    let r = [];
    // r.push({source: source?.length || "--", eventList: eventList?.length || "--", rows: rows?.length || "--"});
    try {
        rows?.forEach(row => {
            let ri = {};
            if (skip) { skip = false; }
            else {
                //r.push({row:row});
                if (row.match(/class="table-sub/)) {
                    // Table sub-heading
                } else if (row.match(/class="table-head/)) {

                    let rowContent = m(row, /<td.*?>(.*?)<\/td>/s);
                    dateString = m(rowContent, />([0-9a-zA-Z .]+)</);
                    let dateWithYear = datex(dateString) + " " + cyear;
                    let date = new Date(dateWithYear);
                    cdate = date.valueOf();
                    if (!cdate) dateString += " ~" + dateWithYear + "~";
                    skip = true;
                    //r.push ({cdate:cdate});

                } else {

                    let columns = row.match(/<td.*?>.*?<\/td>/gs);
                    //r.push({columns: columns.length});
                    if (columns) {
                        let isDoubleBill = columns.length == 5 ? 1 : 0;
                        if (columns.length > 1) {
                            venue = columns?.[1 + isDoubleBill]?.replace(/<.*?>/sg, "")?.trim() || "";
                        }
                        ri.title = columns?.[0 + isDoubleBill]?.replace(/<.*?>/sg, "")?.trim() || "AberJazz";
                        ri.venue = venue;
                        ri.url = m(columns?.[0 + isDoubleBill], /href=['"](.*?)['"]/s);
                        if (ri.url.indexOf(https) != 0) {
                            if (ri.url.indexOf("/") == 0)
                                ri.url = "https://aberjazz.com" + ri.url;
                            else
                                ri.url = "https://aberjazz.com/en/html/" + ri.url;
                        }
                        ri.text = "";
                        ri.dt = cdate;
                        ri.date = dateString;
                        ri.category = "live";
                        ri.image = "https://www.tregroes.co.uk/wp-content/uploads/2018/02/aberjazz-thumb.jpg";
                        r.push(ri);
                    }
                }
            }

        });
    } catch (e) { r.push({ e: e }); }
    return r;
}).friendly = "AberJazz";

(handlers["smallworld"] = async () => {
    let source = await ftext("https://www.smallworld.org.uk/events");
    let showlist = m(source, /<div class=[^>]*eventlist--upcoming.*?>(.*?)<\/article>\s*<\/div>/s);
    let shows = showlist.split(/<article/);
    let r = [];
    shows.forEach(show => {
        let ri = {};
        ri.image = m(show, /src=['"](.*?)['"]/s);
        ri.url = "https://www.smallworld.org.uk" + m(show, /href=['"](.*?)['"]/s);
        ri.title = m(show, /<h1.*?>(.*?)<\/h1>/s).replace(/<.*?>/gs, "");
        ri.venue = sl("SmallWorld", "Byd Bach");
        ri.text = "";
        //ri.date = m(show, /event-time[^>]+datetime=['"](.*?)['"](?:>[0-9:]+)?)/s).replace(/['"]>/, " ");
        ri.date = m(show, /event-time[^>]+datetime=['"](.*?['"](?:>[0-9:]+)?)/s).replace(/['"]>/, " ");
        //ri.date = m(show, /datetime=['"](.*?)['"]/s);
        ri.dt = new Date(ri.date).valueOf();
        ri.category = "live";
        if (ri.dt) {
            r.push(ri);
        }
    })

    await getEventDetails(r, (ri, eventPage) => {
        let description = m(eventPage, /class="eventitem-column-content".*?>(.*?)<\/div>/s);
        let title = new RegExp(`(?:^|¬)[ ¬]*${ri.title} *¬`, "i");
        ri.text = stripText(description).replace(title, "¬").replace(/^[ ¬]+/, "");
        ri.category = ri.text.match(/workshop/i) ? "workshop" : "live";
    });

    return r;
}).friendly = "Small World";

(handlers["haverhub"] = async () => {
    let source = await ftext("https://haverhub.org.uk/events/");
    let showList = m(source, /<div [^>]*tribe-events-pro-photo.*?>.*?<ul.*?>(.*)<\/ul>/s);
    let shows = showList.split(/<li.*?>/s);
    let r = [];
    shows.forEach(show => {
        let ri = {};
        ri.url = m(show, /href=['"](.*?)['"]/s);
        ri.image = m(show, /src=['"](.*?)['"]/s);
        ri.date = m(show, /<time [^>]* datetime="(.*?)"/);
        ri.dt = new Date(ri.date).valueOf();
        ri.title = m(show, /<h3.*?>\s*<a.*?title="(.*?)"/s);
        ri.category = "live";
        ri.venue = "HaverHub";
        ri.text = "";
        if (ri.dt) {
            r.push(ri);
        }
    });

    await getDescriptions(r, /<div[^>]*event-description.*?>(.*?)<\/div>/s);

    return r;
}).friendly = "Haverhub";

(handlers["gwaun"] = async (x) => {
    let fromSavoy = [], fromGwaun = [];
    {
        let r = [];
        let source = await ftext("https://theatrgwaun.savoysystems.co.uk/TheatrGwaun.dll/");

        let shows = source.split(/<div class=['"][^"']*programme.*?>/s);
        shows.forEach(show => {
            let h1 = m(show, /<\s*([^\s>]+)\s[^>]*class=".*?title.*?".*?>(.*?)<\/\1>/s, 2);
            let url = m(h1, /href=['"](.*?)['"]/s);
            let title = m(h1, />(.*?)</);
            let image = m(show, /<img\s+src=['"](.*?)['"]/s);
            let text = stripText(m(show, /<div[^>]+synopsis.*?>(.*?)<\/div>/s));
            let dateList = [...show.matchAll(/PeformanceListDate.*?>(.*?)</sg)];
            let dateSet = [];
            let startDate = "", endDate = "";
            if (dateList && dateList.length > 0) {
                let previous = "";
                dateList.forEach(d => {
                    if (d?.[1] && d[1] != previous) {
                        dateSet.push(d[1]);
                        previous = d[1];
                        if (!startDate) startDate = d[1];
                        endDate = d[1];
                    }
                })
            }
            if (startDate) {
                let dateRange = startDate;
                if (endDate != startDate) {
                    dateRange += " - " + endDate;
                }
                let dt = new Date(startDate).valueOf();
                if (dt) {
                    r.push({
                        date: dateRange,
                        dt: dt,
                        url: url,
                        urlset: show.match(/href="(.*?)"/g).map(href => m(href, /"(.*?)"/s)),
                        title: title.replace(/^FFS */, ""),
                        image: image,
                        text: text,
                        venue: "Theatr Gwaun"
                    });
                }
            }
            /*
            dateSet.forEach(d => {
                let dt = new Date(d).valueOf();
                if (dt) {
                    let ri = {
                        date: d,
                        dt: dt,
                        url: url,
                        urlset: show.match(/href="(.*?)"/g).map(href => m(href, /"(.*?)"/s)),
                        title: title,
                        image: image,
                        text: "",
                        venue: "Theatr Gwaun"
                    };
                    r.push(ri);
                }
            })*/
        })
        fromSavoy = r;
    }

    {
        let sectionCategories = { "ntl-and-roh-screening": "broadcast", "events": "live", "theatre": "live", "cinema": "film" };
        let sectionEvents = [];
        const menus = [];
        await Promise.all(Object.keys(sectionCategories).map(async section => {
            let source = await ftext(`https://theatrgwaun.com/${section}/`);
            let r = [];
            let eventSources = source.split(/"wp_theatre_event"/);
            //console.log(`Section ${section} events ${eventSources.length}`);
            try {
                eventSources.forEach(eventSource => {
                    let ri = {};
                    ri.category = sectionCategories[section];
                    ri.venue = "Theatr Gwaun";
                    ri.image = m(eventSource, /<img[^>]*src="(.*?)"/s);
                    ri.title = m(eventSource, /"wp_theatre_event_title".*?>(.*?)<\/div>/s).replace(/<.*?>/gs, "");
                    ri.url = m(eventSource, /"wp_theatre_event_tickets".*?href="(.*?)"/s);
                    ri.text = m(eventSource, /"wpt_production_categories".*?>(.*?)<\/ul>/s).replace(/<.*?>/g, "");
                    ri.date = m(eventSource, /"wp_theatre_event_datetime".*?>((?:<div.*?>.*?<\/div>\s*)+)<\/div>/s)?.
                        replace(/<.*?>/g, " ")?.trim() || "";
                    ri.dt = new Date(ri.date).valueOf();
                    if (ri.url) {
                        r.push(ri);
                    }
                })
                //console.log(`   Section ${section} got ${r.length}`);
                sectionEvents.push(r);
            } catch (e) { console.log(e.toString()) }
        }));
        fromGwaun = sectionEvents.flat();
        //console.log(`fromGwaun ${fromGwaun.length}`);
    }
    //console.log(`fromSavoy ${fromSavoy.length}`);
    {
        try {
            let notFound = [];
            let byUrl = {};
            fromGwaun.forEach(ev => { byUrl[ev.url.trim()] = ev; });
            fromSavoy.forEach(ev => {
                let found = false;
                ev.urlset?.forEach(u => {
                    let gwaunEvent = byUrl[u.trim()];
                    if (gwaunEvent) {
                        ev.category = gwaunEvent.category;
                        gwaunEvent.used = true;
                        found = true;
                    }
                })
                if (!found) notFound.push(ev);
            })
            //console.log("Unused: " + Object.keys(byUrl).map(k => byUrl[k]).filter(ev => !ev.used).map(ev=>ev.title).join('\n   '));
            //console.log("Not found: " + notFound.map(ev=>ev.title).join("\n  "));
        } catch (e) { console.log(e.toString()) }
    }
    return x ? fromGwaun : fromSavoy;
}).friendly = "Theatr Gwaun";

/*
(handlers["moylgrove"] = async () => {
    let source = await ftext("https://moylgrove.wales/events");
    let ul = m(source, /<ul[^>]*eventList.*?<\/ul>/s, 0);
    let eventLi = ul.split('</li>');
    let r = [];
    eventLi.forEach(li => {
        let ri = {};
        try {
            ri.url = m(li, /data-url=['"](.*?)['"]/);
            ri.image = m(li, /<img [^>]*src=['"](.*?)['"]/s);
            ri.title = attr(li, "eventTitle");
            ri.subtitle = attr(li, "subtitle");
            ri.venue = attr(li, "where") || sl("Moylgrove", "Trewyddel");
            ri.price = attr(li, "eventPrice");
            ri.text = attr(li, "eventDescription");
            ri.category = "live";

            let dsm = m(attr(li, "eventDate"), /^.*?:[0-9][0-9]/, 0).replace(/th | at |nd |st |rd /, ' ');
            //console.log(`[${dsm}]`);
            if (dsm) {
                let date = new Date(dsm);
                ri.date = date.toISOString()?.substring(0, 16).replace("T", " ");
                ri.dt = date?.valueOf() || 0;
                r.push(ri);
            }
        } catch (e) { console.log(e) }
    });
    return r;
}).friendly = "Moylegrove";
*/


(handlers["stdavidscathedral"] = async () => {
    let source = await ftext("https://www.stdavidscathedral.org.uk/whats-on/events");
    let eventSection = m(source, /<section id="block-views-events(.*?)<\/section>/s);
    let eventDiv = eventSection.split('<div class="event">');
    let r = [];
    eventDiv.forEach(div => {
        try {
            let ri = {};
            ri.image = m(div, /<img [^>]*src=['"](.*?)['"]/s);
            if (ri.image && ri.image.indexOf('/') == 0) {
                ri.image = "https://www.stdavidscathedral.org.uk" + ri.image;
            }
            ri.url = m(div, /href=['"](.*?)['"]/s);
            if (ri.url.indexOf("https" != 0)) {
                ri.url = "https://www.stdavidscathedral.org.uk" + ri.url;
            }
            ri.title = m(div, /<div class="std-event-title".*?>(.*?)<\/div>/s);
            ri.venue = "St Davids Cathedral";
            ri.category = "live";
            let dtISO = m(div, /std-event-date.*?content="(.*?)"/s);
            if (dtISO) {
                ri.dt = new Date(dtISO).valueOf() || 0;
                ri.date = dtISO.substring(0, 16).replace("T", " ");
                r.push(ri);
            }
        } catch (e) { console.log(e) }
    });
    await getEventDetails(r, (ri, eventPage) => {
        let img = m(eventPage, /<article[^>]+ node-event.*? field-type-image.*?<img [^>]*?src=["']([^"']*)/s);
        if (img) {
            if (img.indexOf('/') == 0) {
                ri.image = "https://www.stdavidscathedral.org.uk" + img;
            } else {
                ri.image = img;
            }
        }
        ri.text = stripText(m(eventPage, /<article[^>]+ node-event.*? field-name-body.*?>(.*?)<\/article>/s));
    });
    return r;
}).friendly = "St Davids Cathedral";

let ticketsolve = async (tsid, categoryMap, venueNameFilter = null) => {

    let response = await ftext(`https://${tsid}.ticketsolve.com/shows.xml`);
    let venues = response.split("</venue>");

    let r = [];
    venues.forEach(v => {
        try {
            let venueNameElement = v.match(/<name>.*?<\/name>/s);
            if (venueNameElement) {
                let venueName = m(venueNameElement[0], /<!\[CDATA\[(.*?)\]\]/s);
                if (venueNameFilter) {
                    venueName = venueNameFilter(venueName);
                }
                let shows = v.match(/<show .*?<\/show>/sg);
                shows?.forEach(s => {
                    let showNameElement = s.match(/<name>.*?<\/name>/s);
                    if (showNameElement) {
                        let showName = m(showNameElement[0], /<!\[CDATA\[(.*?)\]\]/s);
                        let description = m(s, /<description>(.*?)<\/description>/s);
                        let images = m(s, /<images>(.*)<\/images>/s);
                        let imageUrl = m(images, /(https:[^<]*)/s);
                        let url = m(s, /<url>(.*)<\/url>/);
                        let eventCategory = m(s, /<event_category>(.*)<\/event_category>/s);
                        let category = eventCategory ? Object.keys(categoryMap).find(k =>
                            eventCategory.match(categoryMap[k])) : "live";
                        let eventSection = m(s, /<events>(.*?)<\/events>/s);
                        let events = eventSection.split("</event>");
                        let startDate, endDate = 0;
                        let eventAttributes = [];
                        events.forEach(e => {
                            let date = m(e, /<date_.*?>(.*?)</s);
                            if (!url) url = m(e, /<url>(.*?)<\/url>/s);
                            if (date) {
                                let dt = new Date(date).valueOf();
                                if (!startDate) startDate = dt;
                                endDate = dt;
                            }
                            let eventAttribute = m(e, /<event_attribute>(.*?)</s);
                            if (eventAttribute && date) {
                                if (!eventAttributes[eventAttribute]) eventAttributes[eventAttribute] = [];
                                eventAttributes[eventAttribute].push(date);
                            }
                        });

                        let dateRange = (startDate == endDate)
                            ? new Date(startDate).toLocaleString("en-GB", DMhmformat)
                            : "" + new Date(startDate).toLocaleString("en-GB", DMhmformat)
                            + " - " + new Date(endDate).toLocaleString("en-GB", DMYformat);
                        let specials = [];
                        Object.keys(eventAttributes).forEach(k => {
                            specials.push(k + ": " + eventAttributes[k]
                                .map(d => new Date(d).toLocaleString("en-GB", { day: "numeric", month: "short" }))
                                .join(", ")
                            );
                        })
                        r.push({
                            venue: venueName,
                            date: dateRange,
                            dt: startDate,
                            image: imageUrl,
                            title: showName,
                            subtitle: specials.join("; "),
                            url: url,
                            text: stripText(m(description, /<!\[CDATA\[(.*?)\]\]/s)),
                            category: category
                        });
                    }
                })

            }
        } catch (e) {
            console.log(e);
        }
    })
    return r;
};

/* TicketSource prohibits bots from extracting info, so this doesn't work! */
let ticketsource = async (tsid) => {
    let html = await ftext(`https://www.ticketsource.co.uk/${tsid}`);
    let eventsSection = m(html, /<section [^>]*id="events".*?>(.*?)<\/section>/s);
    let eventsBlocks = eventsSection.split(/<div[^>]*eventRow.*?>/);
    let now = new Date().valueOf();
    let r = [];
    eventsBlocks.forEach(block => {
        try {
            let titleDiv = m(block, /<div [^>]*eventTitle.*?>(.*?)<\/div>/s);
            let title = m(titleDiv, /<span[^>]*"name".*?>(.*?)</s);
            let dateDiv = m(block, /(<div[^>]*startDate.*?<\/div>)/s);
            let event = {
                title: title,
                image: m(block, /src="(.*?)"/s),
                url: `https://ticketsource.co.uk${m(titleDiv, /href="(.*?)"/s)}`,
                date: dateDiv.replaceAll(/<.*?>\s*/gs, ""),
                dt: new Date(m(dateDiv, /content="(.*?)"/s)).valueOf(),
                venue: m(block, /<div[^>]*venueAddress.*?>(.*?)<\/span>/s).replaceAll(/<.*?>/gs, ""),
                category: title.indexOf("NTLive") >= 0 ? "broadcast" : "live"
            };
            if (event.title && event.dt && event.dt > now) {
                r.push(event);
            }
        } catch (e) {
            r.push({ e: e.toString() });
        }
    });
    for (let i = 0, j = 1; j < r.length; j++) {
        if (r[i].url == r[j].url) {
            r[i].endDate = r[j].date;
            r[j].dup = true;
        } else {
            i = j;
        }
    }
    r.forEach(event => {
        if (event.endDate) {
            event.date = `${event.date} - ${event.endDate}`;
        }
    });
    return r.filter(event => !event.dup);
};

(handlers["mwldan"] = async () => {
    return await ticketsolve("mwldan", { broadcast: /Broadcast/, live: /Live/, film: /Cinema|TMFS/ }, n => n.replace(/\s*[0-9]/, ""));
}).friendly = "Mwldan Cardigan";

(handlers["span"] = async () => {
    return await ticketsolve("span-arts", { live: /./ });
}).friendly = "SPAN Arts";


(handlers["stdavids"] = async () => {
    return await ticketsolve("stdavidscathedral", { live: /./ });
}).friendly = "St Davids Cathedral Festival";


(handlers["felinfach"] = async () => {
    return await ticketsolve("theatrfelinfach", { live: /./ });
}).friendly = "Theatr Felinfach";



/* Doesn't work from server, prohibited by TicketSource */
(handlers["_attic"] = async () => {
    return await ticketsource("attic");
}).friendly = "Attic Newcastle Emlyn";



(handlers["dyfed"] = async () => {
    let r = [];
    try {
        const json = await ftext("https://dyfedchoir.co.uk/events.json");
        const strip = json.replace(/\/\*.*?\*\//gs, "").replace(/\s+/, " ");
        const eventList = JSON.parse(strip);
        if (eventList && eventList.length > 0) {
            r = eventList.map(event => {
                let dt = new Date(event['date-utc'] || event['date']);
                return {
                    title: event.title,
                    image: event.image,
                    url: event.book,
                    venue: event.venue,
                    subtitle: event.info,
                    text: event.description,
                    dt: dt.valueOf(),
                    date: dt.toLocaleDateString("en-GB", DMhmformat),
                    category: "live"
                }
            });
        }
    } catch (e) { };

    return r;
}).friendly = "Cor Dyfed";

let gigio = async (source, defaultVenue = "", defaultURL = "") => {
    let r = [];
    try {
        const response = await ftext(source);
        const json = m(response, /<pre id='gigiau'.*?>(.*?)<\/pre>/s);
        const events = JSON.parse(json);
        r = events.map(event => {
            const dtStart = londonTime(event.meta.dtstart);
            let dateRange = dtStart.toLocaleString("en-GB", DMYhmformat).replace(", 00:00", "");
            if (event.meta.dtstart.substring(0, 10) != event.meta.dtend.substring(0, 10)) {
                dateRange += " - ";
                dateRange += londonTime(event.meta.dtend).toLocaleString("en-GB", DMYformat);
            }
            //console.log(`${event.title} ${event.meta.bookinglink}`);
            return {
                title: langSplit(event.title),
                image: event.pic,
                url: event.meta.bookinglink || event.link || defaultURL,
                venue: langSplit(event.meta.venue || defaultVenue),
                text: event.content?.replaceAll(/\[.*?\]/g, ""),
                subtitle: langSplit(event.meta.dtinfo || ""),
                dt: Math.max(dtStart.valueOf(), Date.now()),
                date: dateRange,
                category: (event.title.indexOf("NTLive") < 0 ? "live" : "broadcast")
            }
        })
    } catch (e) { console.log(e.toString()) }
    return r;
}

(handlers["pawb"] = async () => {
    return await gigio("https://www.gigiau.uk/pawb/?json=1");
}).friendly = "Pawb";

(handlers["moylgrove"] = async () => {
    return await gigio("https://moylgrove.wales/events/?json=1",
        "Moylgrove Old School Hall|Neuadd Yr Hen Ysgol Trewyddel",
        "https://moylgrove.wales/events");
}).friendly = "Moylgrove";


/*
(handlers["newportmh"] = async () => {
    return await gigio("https://newportmemorialhall.co.uk/whats-on/?json=1",
        "Newport Memorial Hall|Neuadd Goffa Trefdraeth",
        "");
}).friendly = "Newport MH";
*/


(handlers["peppers"] = async () => {
    return await gigio("https://peppers-hub.co.uk/events/?json=1",
        "Peppers Fishguard|Peppers Abergwaun",
        "https://peppers-hub.co.uk/events/");
}).friendly = "Peppers";

/*
let ticketsource = async (source) => {
    console.log("1 [" + source + "]");
    let r = [];
    try {
        let src = `https://ticketsource.co.uk/${source}?v=${Date.now()}`;
        let response = await ftext(src);
        console.log("2 file [" + "] " + src + response.length + "\n" + response.substring(0,1000));
        let sections = response.split("<section");
        console.log("Sections " + sections.length);
        sections.forEach(s => console.log(":- " + s.substring(0,100)));
        let eventsSection = m(response, /id="events".*?>(.*)section/s);
        console.log("events section " + eventsSection.length);
        let venues = eventsSection.split(/eventRow/);
        console.log("venues " + venues.length);
        venues.forEach(v => {
            console.log(v);
            if (v) {
                let ri = {};
                ri.url = `https://ticketsource.co.uk` + m(v, /href="([^"]*)/);
                ri.image = m(v, /<img [^>]*src="([^"]*)"/s);/*
                ri.title = m(v, /eventTitle.*?>(.*?)<\/div>/s).replace(/<.*?>/g, "");
                ri.venue = m(v, /venueAddress.*?>(.*?)<\/span>/s).replace(/<.*?>/g, "");
                ri.date = m(/dateTime.*?>(.*?)<\/div>/s).replace(/<.*?>/g, "");
                ri.dt = new Date(m(/dateTime.*?content="([^"]*)/s)).valueOf();
                ri.text = "Côr Dyfed Choir";
                if (ri.dt && ri.url) {
                    r.push(ri);
                } 
            }
        });
    } catch (e) { console.log(e.toString()) }
    return r;
}
handlers["cordyfed"] = await ticketsource("cor-dyfed-choir");
*/

(handlers["rhosygilwen"] = async () => {
    let response = await fetch(`https://rhosygilwen.co.uk/wp-admin/admin-ajax.php?action=mec_grid_load_more&atts[sk-options][grid][limit]=100`).then(r => r.json());
    let chunks = response.html?.match(/<article.*?<\/article>|<script.*?<\/script>/gs) || [];

    let r = [];
    chunks.forEach(v => {
        if (v.indexOf("<script") == 0) {
            let jsonMatch = v.match(/\{.*\}/s)[0];
            let jso = JSON.parse(jsonMatch);
            // Cope with BST bug in Rhosygilwen 
            let date = new Date(jso.startDate.replace("+01:", "+02:"));
            let dateString = date.toLocaleString("en-GB", DMYhmformat);
            r.push({
                date: dateString,
                dt: date.valueOf(),
                venue: "Rhosygilwen",
                price: jso.offers?.price,
                image: jso.image,
                title: jso.name,
                category: "live",
                url: jso.url,
                text: stripText(jso.description)
            });
        }
    });
    return r;
}).friendly = "Rhosygilwen";

(handlers["festivalarts"] = async () => {
    let response = await ftext("https://www.festivalartsuk.com/current-season");
    let major = response.substring(Math.max(0, response.indexOf("EVENTS_ROOT_NODE")));
    let chunks = major.split(/<\/li>/);
    let r = [];
    chunks.forEach(v => {
        let item = {};
        item.image = m(v, /<img[^>]+src="([^"]*?\/media\/[^\/"?]+)/s);
        item.title = m(v, /data-hook="ev-list-item-title".*?>(.*?)<\/span>/s);
        item.category = "live";
        item.date = m(v, /data-hook="date".*?>([^<]+)/s);
        item.dt = new Date(item.date.replace(/[-–].*/, ""))?.valueOf() || 0;
        item.venue = m(v, /data-hook="ev-list-item-location".*?>(.*?)<\/div>/s).replaceAll(/<.+?>/g, "");
        item.description = m(v, /data-hook="ev-list-item-description".*?>([^<]*)/s);
        item.url = m(v, /data-hook="ev-rsvp-button".*?href="(.*?)"/s);
        if (item.dt && item.title) {
            r.push(item);
        }
    });
    return r;
}).friendly = "Festival Arts";

function stripUrl(u) {
    return m(u, /(https?:\/\/[-_+=.%&?#/()a-z0-9]+)/i);
}

function sanitizeEvents(r) {
    r.forEach(ri => {
        ri.title = stripText(ri.title);
        ri.url = stripUrl(ri.url);
        ri.date = stripText(ri.date);
        ri.venue = stripText(ri.venue);
        ri.image = stripUrl(ri.image);
        ri.text = stripText(ri.text);
    })
}


const azureHandler = async function (context, req) {
    let r = [];
    try {
        const venue = req.query?.venue || "";
        const x = req.query?.x;
        //context.log("Events index venue=" + venue);
        if (venue) {
            let handler = handlers[venue];
            if (handler) {
                //console.log(venue);
                r = await handler(x);
                //console.log(venue, r.length);
                r.forEach(rr => rr.source = venue);
            }
        } else {
            let kk = Object.keys(handlers);
            r = {};
            kk.forEach(k => { if (k.indexOf("_") != 0) { r[k] = handlers[k].friendly || k; } });
        }
        context.res = {
            body: JSON.stringify(r),
            headers: { "Content-Type": "application/json" },
            status: 200
        }
    } catch (e) { console.log(JSON.stringify(e)); }
    return r;
}

// Export for both Azure Functions and AWS Lambda
module.exports = azureHandler;

// AWS Lambda handler (always export for serverless-offline compatibility)
const { wrapAzureFunctionForLambda } = require('../SharedCode/lambdaWrapper.js');
module.exports.handler = wrapAzureFunctionForLambda(azureHandler);

//console.log(module);
//console.log(handlers);