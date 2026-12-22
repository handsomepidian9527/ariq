/**
 * Verified SHA-256 manifests for unmodified legacy Needle releases prior to
 * ARIQ rebranding (v0.2.0-alpha.1, v0.1.4, v0.1.1, v0.1.0).
 *
 * Computed directly from repository git history:
 *   - 0.2.0-alpha.1: commit 64b6898
 *   - 0.1.4: commit 71754ad
 *   - 0.1.1: commit 4f58ca9
 *   - 0.1.0: commit 0030896
 */

export const LEGACY_NEEDLE_SKILL_NAMES = [
  'needle',
  'needle-search',
  'needle-discover',
  'needle-trace',
  'needle-competitors',
  'needle-compose',
];

export const LEGACY_VERSION_ORDER = ['0.2.0-alpha.1', '0.1.4', '0.1.1', '0.1.0'];

export const LEGACY_SKILL_MANIFESTS = {
  "0.2.0-alpha.1": {
    "needle-competitors": {
      "SKILL.md": "cbaf4aa4eada9d9591783dcfae3168b5d8ea6a041b829e8593dc32726bda3794",
      "agents/openai.yaml": "47c190d16fcb8d28cc6baf8f9ec806563219ecc9dc7e6801e2f8bcb636d8929e"
    },
    "needle-compose": {
      "SKILL.md": "b133fecb91037796c29e0a87bb6711d2f536a03b3417da178c3c12c2c66ae4e5",
      "agents/openai.yaml": "ac7e2d3bc3e6a36aacf4c7eb76bef18b983207b368158af29d93ef42482ba7fa"
    },
    "needle-discover": {
      "SKILL.md": "d8535f8851454fce31c82fef0b896478230730bb829e4ccf9d0f8429a5a18c09",
      "agents/openai.yaml": "5545e10442bbce062caa0c3f5d302a43dbd36f51c4452e54d21efee2004e5c33"
    },
    "needle-search": {
      "SKILL.md": "e66fece51a3a247413c969bc142930a16a9c9246b0fdb5c07865e8cb969993cf",
      "agents/openai.yaml": "752ec5053e5c689471f012a3406df7e02c06fdee8029584b416a391f0ba0268e"
    },
    "needle-trace": {
      "SKILL.md": "b397daac47a80f9b6d0c634c4366cf3479eec5fce1a4e28cb2bda5965fc61763",
      "agents/openai.yaml": "163e7a94cd24c90ddc80b53b2aba13993d4d57fe40973ec79a2f4c111d246efd"
    },
    "needle": {
      "SKILL.md": "d8520eb530028d57a84b31e578786af6c67287e196a3764c99b3c2af6888b351",
      "agents/openai.yaml": "64bca1559b878e05efd32fac99090e1e503ffe569c8d28a3748a97d97b38aee0",
      "references/depth-and-budgets.md": "6f4cb6a177f58560c73202a9b6f003be0b8db88627c590692463ebd60e428bd7",
      "references/evidence-rules.md": "fc32f092924257816086ad4f685e18eeeec9acfffb2de2a7af3d32f0a9afd33e",
      "references/handoff-template.md": "c2892f7b8775b756560e2003ff8e56b9fee3679b7050091b64f26c81eca3544e"
    }
  },
  "0.1.4": {
    "needle-competitors": {
      "SKILL.md": "112f247ec6a7f1d4258446790a2207e79321e422e53bcbcb66c623a54d1f6b37",
      "agents/openai.yaml": "47c190d16fcb8d28cc6baf8f9ec806563219ecc9dc7e6801e2f8bcb636d8929e"
    },
    "needle-compose": {
      "SKILL.md": "dcbe297b97d419109e3a34d63dc92721fc1582619d065b1eb5fa2e71e8e540e3",
      "agents/openai.yaml": "ac7e2d3bc3e6a36aacf4c7eb76bef18b983207b368158af29d93ef42482ba7fa"
    },
    "needle-discover": {
      "SKILL.md": "b179fa9ddd4542120a6db343adf42494bbc480b0d646b72a8f1fed80a9ba32c3",
      "agents/openai.yaml": "5545e10442bbce062caa0c3f5d302a43dbd36f51c4452e54d21efee2004e5c33"
    },
    "needle-search": {
      "SKILL.md": "d5984a0db34bae4d881757e7b9a7555d166509495f6c0d45bf793ca5fed1fc04",
      "agents/openai.yaml": "752ec5053e5c689471f012a3406df7e02c06fdee8029584b416a391f0ba0268e"
    },
    "needle-trace": {
      "SKILL.md": "de5665ac5346fb26f17744dff8fbf1776ea5fd76a42da7b0c3216d6a696eef04",
      "agents/openai.yaml": "163e7a94cd24c90ddc80b53b2aba13993d4d57fe40973ec79a2f4c111d246efd"
    },
    "needle": {
      "SKILL.md": "365b26ad0c740feb267927e633e89d7254166bd09e2ca530e4cfe67115d46c45",
      "agents/openai.yaml": "64bca1559b878e05efd32fac99090e1e503ffe569c8d28a3748a97d97b38aee0",
      "references/depth-and-budgets.md": "a5d8880ecaf7142ab3b0d52a7010d0ab9f06fe5bb221bdaedc8260e71dac041e",
      "references/evidence-rules.md": "8c9790e891eb3de105674ca7bd93bd7d1ffcb8c62a34bcb70ec95044d476d605",
      "references/handoff-template.md": "c2892f7b8775b756560e2003ff8e56b9fee3679b7050091b64f26c81eca3544e"
    }
  },
  "0.1.1": {
    "needle-competitors": {
      "SKILL.md": "93ee19d7e42b833f7605f67453f86943bb6e8e9e32f37b43142daa4f6b18f962",
      "agents/openai.yaml": "47c190d16fcb8d28cc6baf8f9ec806563219ecc9dc7e6801e2f8bcb636d8929e"
    },
    "needle-compose": {
      "SKILL.md": "fb6662ca22486ba245e5f841410f5752e5366a38001a1bb4f2f6a0a97fedc2d8",
      "agents/openai.yaml": "ac7e2d3bc3e6a36aacf4c7eb76bef18b983207b368158af29d93ef42482ba7fa"
    },
    "needle-discover": {
      "SKILL.md": "902f4d2ab40ca6ef725f4d22e10b5719c827734e3df631254ec1674c961f4b90",
      "agents/openai.yaml": "5545e10442bbce062caa0c3f5d302a43dbd36f51c4452e54d21efee2004e5c33"
    },
    "needle-search": {
      "SKILL.md": "6389dae1e8c7f4ee1e4b34e1ef1e0d9f96189b944f2a2e93bf717fa685996c16",
      "agents/openai.yaml": "752ec5053e5c689471f012a3406df7e02c06fdee8029584b416a391f0ba0268e"
    },
    "needle-trace": {
      "SKILL.md": "af0e2530035421981c65e82b387b385e1626c37b301dcb8c4c90424c3cc76836",
      "agents/openai.yaml": "163e7a94cd24c90ddc80b53b2aba13993d4d57fe40973ec79a2f4c111d246efd"
    },
    "needle": {
      "SKILL.md": "b204dba59a96010d4be30b8241f73144d1f527cc99109b3414ebe97e9bdd3c43",
      "agents/openai.yaml": "64bca1559b878e05efd32fac99090e1e503ffe569c8d28a3748a97d97b38aee0",
      "references/depth-and-budgets.md": "a5d8880ecaf7142ab3b0d52a7010d0ab9f06fe5bb221bdaedc8260e71dac041e",
      "references/evidence-rules.md": "afdf38bfa7c78b3849e46ea08644cde08847ac8b8d1b6a456efc7c98033e7959",
      "references/handoff-template.md": "8cefb5d9166fd278d98a8f62ce41d8398ad8a149d45605387aa7a0eb4314f8fb"
    }
  },
  "0.1.0": {
    "needle-competitors": {
      "SKILL.md": "03b6a7dc432f6b310608d1c0e0720af88da3c31efb0a2a09c8f57c91a9da4242",
      "agents/openai.yaml": "47c190d16fcb8d28cc6baf8f9ec806563219ecc9dc7e6801e2f8bcb636d8929e"
    },
    "needle-compose": {
      "SKILL.md": "7f4b855da547c40d9dd60c494f963d41aeeff717f67c5ad8557741eb05855fff",
      "agents/openai.yaml": "ac7e2d3bc3e6a36aacf4c7eb76bef18b983207b368158af29d93ef42482ba7fa"
    },
    "needle-discover": {
      "SKILL.md": "18e81fbc57924365b9d870711a771b90eddf1ded0f330adea561c8804c083de0",
      "agents/openai.yaml": "5545e10442bbce062caa0c3f5d302a43dbd36f51c4452e54d21efee2004e5c33"
    },
    "needle-search": {
      "SKILL.md": "43ecff87744cc497f989953b5632a939068c3d8779c74a819c615b1edc005406",
      "agents/openai.yaml": "752ec5053e5c689471f012a3406df7e02c06fdee8029584b416a391f0ba0268e"
    },
    "needle-trace": {
      "SKILL.md": "c7dd05dbe99e7b44956e78c4576ac28852196d9e22d2955af88813b6ed793b6d",
      "agents/openai.yaml": "163e7a94cd24c90ddc80b53b2aba13993d4d57fe40973ec79a2f4c111d246efd"
    },
    "needle": {
      "SKILL.md": "a5646c387579b9083eddfa8c25aaeb892d1ca7d4dd0d9eb1e570c0781f119c65",
      "agents/openai.yaml": "64bca1559b878e05efd32fac99090e1e503ffe569c8d28a3748a97d97b38aee0",
      "references/depth-and-budgets.md": "a5d8880ecaf7142ab3b0d52a7010d0ab9f06fe5bb221bdaedc8260e71dac041e",
      "references/evidence-rules.md": "afdf38bfa7c78b3849e46ea08644cde08847ac8b8d1b6a456efc7c98033e7959",
      "references/handoff-template.md": "8cefb5d9166fd278d98a8f62ce41d8398ad8a149d45605387aa7a0eb4314f8fb"
    }
  }
};
