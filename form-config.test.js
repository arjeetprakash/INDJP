import test from "node:test";
import assert from "node:assert/strict";
import { defaultJoinForm, validateJoinFormDefinition } from "./form-config.js";

test("default membership forms contain translated sections and required identity fields", () => {
  const hindi = defaultJoinForm("hi");
  const english = defaultJoinForm("en");
  assert.equal(hindi.sections[0].fields.find((field) => field.key === "name").required, true);
  assert.equal(hindi.sections[0].fields.find((field) => field.key === "email").required, true);
  assert.equal(english.sections[0].title, "Personal information");
  assert.notEqual(hindi.sections[0].title, english.sections[0].title);
});

test("membership form definition accepts custom sections and optional fields", () => {
  const result = validateJoinFormDefinition({
    sections: [
      {
        id: "extra_details",
        title: "Extra details",
        fields: [
          { key: "district", label: "District", type: "text", required: false },
          {
            key: "interest",
            label: "Area of interest",
            type: "select",
            options: ["Youth", "Farmers"],
            required: true,
          },
        ],
      },
    ],
  });
  assert.equal(result.error, null);
  assert.equal(result.definition.sections[0].fields[0].required, false);
  assert.deepEqual(result.definition.sections[0].fields[1].options, ["Youth", "Farmers"]);
});

test("membership form definition rejects duplicate keys, invalid select options and empty forms", () => {
  assert.match(
    validateJoinFormDefinition({ sections: [] }).error,
    /between 1 and 12 form sections/,
  );
  assert.match(
    validateJoinFormDefinition({
      sections: [{
        id: "personal_information",
        title: "Personal",
        fields: [
          { key: "district", label: "District", type: "text" },
          { key: "district", label: "Other district", type: "text" },
        ],
      }],
    }).error,
    /unique key/,
  );
  for (const options of [["Only one"], ["Same", "Same"]]) {
    assert.match(
      validateJoinFormDefinition({
        sections: [{
          id: "personal_information",
          title: "Personal",
          fields: [{ key: "interest", label: "Interest", type: "select", options }],
        }],
      }).error,
      /at least two options/,
    );
  }
});
