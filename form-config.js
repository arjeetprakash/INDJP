const defaultDefinitions = {
  hi: {
    sections: [
      {
        id: "personal_information",
        title: "व्यक्तिगत जानकारी",
        fields: [
          { key: "name", label: "पूरा नाम", type: "text", required: true },
          { key: "email", label: "ईमेल", type: "email", required: true },
          { key: "phone", label: "फ़ोन", type: "tel", required: false },
          { key: "location", label: "शहर / ज़िला", type: "text", required: false },
        ],
      },
      {
        id: "about_you",
        title: "आपके बारे में",
        fields: [
          { key: "message", label: "आप पार्टी से क्यों जुड़ना चाहते हैं?", type: "textarea", required: false },
        ],
      },
    ],
  },
  en: {
    sections: [
      {
        id: "personal_information",
        title: "Personal information",
        fields: [
          { key: "name", label: "Full name", type: "text", required: true },
          { key: "email", label: "Email", type: "email", required: true },
          { key: "phone", label: "Phone", type: "tel", required: false },
          { key: "location", label: "City / District", type: "text", required: false },
        ],
      },
      {
        id: "about_you",
        title: "About you",
        fields: [
          { key: "message", label: "Why would you like to join the party?", type: "textarea", required: false },
        ],
      },
    ],
  },
};

const fieldTypes = new Set(["text", "email", "tel", "textarea", "select"]);
const keyPattern = /^[a-z][a-z0-9_]{1,39}$/;

export function defaultJoinForm(locale) {
  return structuredClone(defaultDefinitions[locale === "en" ? "en" : "hi"]);
}

export function validateJoinFormDefinition(value) {
  if (!value || !Array.isArray(value.sections) || value.sections.length < 1 || value.sections.length > 12) {
    return { definition: null, error: "Add between 1 and 12 form sections." };
  }
  const sectionIds = new Set();
  const fieldKeys = new Set();
  let fieldCount = 0;
  const sections = [];

  for (const section of value.sections) {
    const id = typeof section?.id === "string" ? section.id : "";
    const title = typeof section?.title === "string" ? section.title.trim().slice(0, 120) : "";
    if (!keyPattern.test(id) || sectionIds.has(id) || !title) {
      return { definition: null, error: "Each section needs a unique ID and a title." };
    }
    if (!Array.isArray(section.fields) || section.fields.length > 16) {
      return { definition: null, error: "Each section can contain up to 16 fields." };
    }
    sectionIds.add(id);
    const fields = [];

    for (const field of section.fields) {
      const key = typeof field?.key === "string" ? field.key : "";
      const label = typeof field?.label === "string" ? field.label.trim().slice(0, 120) : "";
      if (!keyPattern.test(key) || fieldKeys.has(key) || !label || !fieldTypes.has(field.type)) {
        return { definition: null, error: "Each form field needs a unique key, a label and a supported type." };
      }
      fieldKeys.add(key);
      fieldCount += 1;
      const normalized = {
        key,
        label,
        type: field.type,
        required: field.required === true,
      };
      if (field.type === "select") {
        const options = Array.isArray(field.options)
          ? field.options
              .filter((option) => typeof option === "string")
              .map((option) => option.trim().slice(0, 100))
              .filter(Boolean)
              .slice(0, 30)
          : [];
        const uniqueOptions = [...new Set(options)];
        if (uniqueOptions.length < 2) {
          return { definition: null, error: `Add at least two options for “${label}”.` };
        }
        normalized.options = uniqueOptions;
      }
      fields.push(normalized);
    }
    sections.push({ id, title, fields });
  }

  if (fieldCount < 1 || fieldCount > 40) {
    return { definition: null, error: "Add between 1 and 40 form fields." };
  }
  return { definition: { sections }, error: null };
}
