const translations = {
  en: {secure:"Secure customer portal",eyebrow:"YOUR CONNECTION. YOUR CONTROL.",heroLine1:"Your VPN,",heroLine2:"made simple.",heroDescription:"Sign in securely to manage your PN-CAM VPN service, subscription and connected devices.",proof:"Private by design. Built for a smoother connection.",accountAccess:"ACCOUNT ACCESS",welcome:"Welcome back",loginDescription:"Continue with Telegram. It only takes a moment.",continueTelegram:"Continue with Telegram",secureSignIn:"SECURE SIGN-IN",privacy:"Your login is protected with encrypted authentication. We never ask for your Telegram password.",signedInAs:"SIGNED IN AS",accountReady:"Portal session active",sessionProtected:"Your account session is protected.",viewDashboard:"View dashboard",signOut:"Sign out",overview:"AT A GLANCE",everythingTogether:"Everything in one place.",portalPreview:"CUSTOMER PORTAL",vpnService:"VPN SERVICE",yourConnection:"Your connection",connectionDescription:"View your VPN account and connection details in one place.",subscription:"SUBSCRIPTION",planAndRenew:"Plan & renewal",subscriptionDescription:"Check your plan, expiry date and renewal options.",payments:"PAYMENTS",simplePayments:"Simple payments",paymentsDescription:"Track invoices and verified payment status.",comingNext:"COMING NEXT",myVpnAccounts:"My VPN accounts",readOnly:"READ ONLY",loadingAccounts:"Loading your VPN accounts…",noAccounts:"No VPN accounts are linked to your portal yet.",accountLoadError:"We could not load your VPN accounts. Please try again later.",enabled:"Enabled",disabled:"Disabled",expires:"Expires",dataUsage:"Data used",devices:"Device limit",ipLimit:"IP limit",footerNote:"A better way to stay connected." },
  km: {secure:"វិបផតថលអតិថិជនមានសុវត្ថិភាព",eyebrow:"ការតភ្ជាប់របស់អ្នក។ ការគ្រប់គ្រងរបស់អ្នក។",heroLine1:"VPN របស់អ្នក,",heroLine2:"កាន់តែងាយស្រួល។",heroDescription:"ចូលគណនីដោយសុវត្ថិភាព ដើម្បីគ្រប់គ្រងសេវា PN-CAM VPN ការជាវ និងឧបករណ៍របស់អ្នក។",proof:"រចនាឡើងដើម្បីរក្សាឯកជនភាព និងការតភ្ជាប់រលូន។",accountAccess:"ការចូលប្រើគណនី",welcome:"សូមស្វាគមន៍មកវិញ",loginDescription:"បន្តដោយប្រើ Telegram។ ចំណាយពេលតែបន្តិចប៉ុណ្ណោះ។",continueTelegram:"បន្តដោយប្រើ Telegram",secureSignIn:"ការចូលគណនីមានសុវត្ថិភាព",privacy:"ការចូលគណនីរបស់អ្នកត្រូវបានការពារដោយការផ្ទៀងផ្ទាត់ដែលមានសុវត្ថិភាព។ យើងមិនស្នើសុំពាក្យសម្ងាត់ Telegram របស់អ្នកទេ។",signedInAs:"បានចូលគណនីជា",accountReady:"សម័យចូលប្រើវិបផតថលសកម្ម",sessionProtected:"សម័យគណនីរបស់អ្នកត្រូវបានការពារ។",viewDashboard:"មើលផ្ទាំងគ្រប់គ្រង",signOut:"ចាកចេញ",overview:"ទិដ្ឋភាពទូទៅ",everythingTogether:"អ្វីៗទាំងអស់នៅកន្លែងតែមួយ។",portalPreview:"វិបផតថលអតិថិជន",vpnService:"សេវា VPN",yourConnection:"ការតភ្ជាប់របស់អ្នក",connectionDescription:"មើលគណនី VPN និងព័ត៌មានលម្អិតអំពីការតភ្ជាប់របស់អ្នក។",subscription:"ការជាវ",planAndRenew:"គម្រោង និងការបន្ត",subscriptionDescription:"ពិនិត្យគម្រោង កាលបរិច្ឆេទផុតកំណត់ និងជម្រើសបន្ត។",payments:"ការទូទាត់",simplePayments:"ការទូទាត់ងាយស្រួល",paymentsDescription:"តាមដានវិក្កយបត្រ និងស្ថានភាពទូទាត់ដែលបានផ្ទៀងផ្ទាត់។",comingNext:"នឹងមានឆាប់ៗនេះ",myVpnAccounts:"គណនី VPN របស់ខ្ញុំ",readOnly:"មើលតែប៉ុណ្ណោះ",loadingAccounts:"កំពុងផ្ទុកគណនី VPN របស់អ្នក…",noAccounts:"មិនទាន់មានគណនី VPN ភ្ជាប់ជាមួយវិបផតថលរបស់អ្នកទេ។",accountLoadError:"មិនអាចផ្ទុកគណនី VPN បានទេ។ សូមព្យាយាមម្ដងទៀតនៅពេលក្រោយ។",enabled:"បានបើក",disabled:"បានបិទ",expires:"ផុតកំណត់",dataUsage:"ទិន្នន័យបានប្រើ",devices:"ចំនួនឧបករណ៍",ipLimit:"កម្រិត IP",footerNote:"វិធីកាន់តែល្អក្នុងការរក្សាការតភ្ជាប់។" }
};
let language = localStorage.getItem("pncam-language") || "en";
function applyLanguage() {
  document.documentElement.lang = language === "km" ? "km" : "en";
  document.querySelectorAll("[data-i18n]").forEach(el => {
    const value = translations[language][el.dataset.i18n];
    if (value) el.textContent = value;
  });
  document.getElementById("language-toggle").textContent = language === "en" ? "ខ្មែរ" : "English";
}
document.getElementById("language-toggle").addEventListener("click", () => {
  language = language === "en" ? "km" : "en";
  localStorage.setItem("pncam-language", language);
  applyLanguage();
});
function showError(message) {
  const error = document.getElementById("auth-error");
  error.textContent = message;
  error.hidden = false;
}

async function loadAccounts() {
  const panel = document.getElementById("vpn-accounts");
  const message = document.getElementById("accounts-message");
  const grid = document.getElementById("accounts-grid");
  panel.hidden = false;
  message.hidden = false;
  message.textContent = translations[language].loadingAccounts;
  grid.replaceChildren();
  try {
    const response = await fetch("/api/customer/accounts", {
      credentials: "same-origin",
      headers: { Accept: "application/json" },
    });
    if (!response.ok) throw new Error("accounts_unavailable");
    const data = await response.json();
    const accounts = Array.isArray(data.accounts) ? data.accounts : [];
    if (accounts.length === 0) {
      message.textContent = translations[language].noAccounts;
      return;
    }
    message.hidden = true;
    for (const account of accounts) {
      const card = document.createElement("article");
      card.className = "vpn-account-card";
      const heading = document.createElement("div");
      heading.className = "vpn-account-heading";
      const name = document.createElement("h3");
      name.textContent = typeof account.name === "string" && account.name.trim() ? account.name : "VPN account";
      const status = document.createElement("span");
      status.className = account.enabled === true ? "account-status is-enabled" : "account-status is-disabled";
      status.textContent = account.enabled === true ? translations[language].enabled : translations[language].disabled;
      heading.append(name, status);
      card.append(heading);
      const details = document.createElement("dl");
      details.className = "vpn-account-details";
      const addDetail = (label, value) => {
        const item = document.createElement("div");
        const term = document.createElement("dt");
        const description = document.createElement("dd");
        term.textContent = label;
        description.textContent = value;
        item.append(term, description);
        details.append(item);
      };
      const used = Number(account.usedBytes);
      const quota = Number(account.bandwidthLimitBytes);
      const usage = Number.isFinite(used) && Number.isFinite(quota) && quota > 0
        ? (used / 1e9).toFixed(2) + " / " + (quota / 1e9).toFixed(2) + " GB"
        : Number.isFinite(used) ? (used / 1e9).toFixed(2) + " GB" : "—";
      addDetail(translations[language].expires, account.expiresAt || "—");
      addDetail(translations[language].dataUsage, usage);
      addDetail(translations[language].devices, String(account.deviceLimit ?? "—"));
      addDetail(translations[language].ipLimit, String(account.clientIpLimit ?? "—"));
      card.append(details);
      grid.append(card);
    }
  } catch {
    message.hidden = false;
    message.textContent = translations[language].accountLoadError;
  }
}
async function loadSession() {
  try {
    const response = await fetch("/api/me", { credentials: "same-origin", headers: { Accept: "application/json" } });
    if (response.status === 401) return;
    if (!response.ok) throw new Error("Unable to load your account right now.");
    const data = await response.json();
    const customer = data.customer;
    document.getElementById("signed-out").hidden = true;
    document.getElementById("signed-in").hidden = false;
    const name = customer.display_name || customer.username || "PN-CAM Customer";
    document.getElementById("customer-name").textContent = name;
    await loadAccounts();
    document.getElementById("customer-username").textContent = customer.username ? "@" + customer.username : "";
    const avatar = document.getElementById("avatar");
    if (customer.avatar_url) {
      const img = document.createElement("img");
      img.src = customer.avatar_url;
      img.alt = "";
      avatar.replaceChildren(img);
    } else {
      avatar.textContent = name.trim().charAt(0).toUpperCase() || "P";
    }
  } catch (error) {
    showError(error.message || "Unable to load your account.");
  }
}
document.getElementById("logout-button").addEventListener("click", async () => {
  const button = document.getElementById("logout-button");
  button.disabled = true;
  try {
    const response = await fetch("/auth/logout", { method: "POST", credentials: "same-origin", headers: { "Accept": "application/json" } });
    if (!response.ok) throw new Error("Sign out failed. Please try again.");
    window.location.assign("/");
  } catch (error) {
    button.disabled = false;
    showError(error.message || "Sign out failed.");
  }
});
document.getElementById("year").textContent = new Date().getFullYear();
applyLanguage();
loadSession();
